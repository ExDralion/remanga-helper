(() => {
  const ROOT_ID = 'sailorm-remanga-helper-root';
  const apiFetch = (input, options = {}) => ReMangaApi.fetch(input, options, { siteOrigin: location.origin });
  const CARD_DOM_RE = /(card|cards|drop|deck|inventory|карточ|карта|колода)/i;
  // Карты на ReManga зачисляются автоматически; сайт сообщает о них уведомлением.
  const CARD_DROP_TOAST_RE = /(?:вы получили (?:карту|карточку) за чтение|вам выпала (?:карта|карточка)|выпала (?:карта|карточка)|получена (?:карта|карточка)|даровал(?:а)? (?:вам\s+)?карточку)/i;
  const CARD_DROP_PARSE_RE = /(?:вам\s+)?выпала\s+(?:карта|карточка)\s+(.+?)(?:\s*\(([A-ZА-Я0-9+-]+)\))?(?:[.!]|$)/i;

  let root;
  let shadow;
  let state = null;
  const actionBindings = new WeakMap();
  let localTab = 'chapters';
  const settingsControls = globalThis.ReMangaSettingControls?.create({
    getSettings: () => state?.settings,
    save: patch => send('rh_save_settings', { settings: { ...patch, siteOrigin: location.origin } }),
    onChange: applySettingChange,
    onSaved: (name, value) => {
      if (name === 'normaAuto' && value && state?.settings?.normaAuto === true) normaAutoTick();
      if (name === 'murimAutoDust' && value && state?.settings?.murimAutoDust === true && !murimBusy) runMurim(() => murimAutoDustRun(false));
      if (name !== 'helperTheme') scheduleRefresh();
    },
    onError: showError
  });
  const cityDataHealth = globalThis.SailorCityDataHealth?.createIndicator({getRoot:()=>shadow,getSettings:()=>state?.settings,getRoute:()=>localTab});
  const cityPanel = globalThis.SailorCityPanel?.create({
    call: (command, payload) => send('rh_city', { command, payload }),
    onDataStatus: (owner,error) => cityDataHealth?.report(owner,error),
    onChange: (background = false) => { if (panelOpen && localTab === 'city') render(true, background); }
  });
  const notificationPanel = globalThis.ReMangaNotifications?.create({
    request: async (path, options = {}) => {
      if (options.method !== 'POST') {
        const result = await send('rh_transport', { url: 'https://api.remanga.org' + path, method: 'GET' });
        let data = null; try { data = JSON.parse(result.body); } catch (_error) {}
        return { ok: result.status >= 200 && result.status < 300, status: result.status, data };
      }
      const result = await send('rh_clear_notifications', { accountId: options.accountId, body: options.body });
      return { ok: result.status >= 200 && result.status < 300, status: result.status, data: result.data };
    }, identity: () => getMyUserId(true), scope: () => globalThis.ReMangaApi?.documentToken?.() || '',
    onChange: () => { if (panelOpen && localTab === 'notifications') render(true); },
    onCleared: () => {
      if (!/^\/user\/notifications(?:\/|$)/.test(location.pathname)) return false;
      location.reload();
      return true;
    }
  });
  let settingsSubTab = 'sources';
  let helperThemeSubTab = '';
  const HELPER_THEMES = new Set(['light', 'black', 'aurora', 'midnight', 'forest']);
  const LEGACY_HELPER_THEMES = Object.freeze({ classic: 'black', nebula: 'aurora', sakura: 'midnight', solar: 'light' });
  const NAV_GROUPS = Object.freeze([
    { id: 'farm', title: 'Фарм', subtitle: 'Норма, лайки и карты', tabs: [['chapters', 'Норма'], ['likes', 'Лайки'], ['cards', 'Карты']] },
    { id: 'collection', title: 'Коллекция', subtitle: 'Инвентарь и паки', tabs: [['inventory', 'Инвентарь'], ['packs', 'Паки']] },
    { id: 'activity', title: 'Активности', subtitle: 'Battlepass и Город карт', tabs: [['battlepass', 'Battlepass'], ['city', 'Город карт']] },
    { id: 'community', title: 'Сообщество', subtitle: 'Люди и промокоды', tabs: [['people', 'Люди'], ['code', 'Промокоды']] },
    { id: 'notifications', title: 'Уведомления', subtitle: 'Обновления, социальное и важное', tabs: [['notifications', 'Уведомления']] },
    { id: 'appearance', title: 'Оформление', subtitle: 'Premium+ и визуал', tabs: [['premium', 'Premium+'], ['visual', 'Визуал']] },
    { id: 'settings', title: 'Настройки', subtitle: 'Автоматизация и оформление', tabs: [['settings', 'Настройки']] }
  ]);
  const NAV_ICONS = Object.freeze({
    chapters: '<path d="M12 5C8 2 3 4 3 4v16s5-2 9 1c4-3 9-1 9-1V4s-5-2-9 1Zm0 0v16"/>',
    likes: '<path d="m12 21-8-8C-2 7 6-1 12 6c6-7 14 1 8 7Z"/>',
    cards: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="m12 7 3 5-3 5-3-5z"/>',
    inventory: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    packs: '<path d="m12 3 9 5-9 5-9-5Zm-9 5v10l9 5 9-5V8M12 13v10M7 5l10 6"/>',
    battlepass: '<path d="M5 21V3m0 1c5-4 9 4 14 0v11c-5 4-9-4-14 0"/>',
    city: '<path d="M3 21V9h7v12m0-15V3h11v18M1 21h22M6 12v2m0 3v1m8-11h1m3 0h1m-5 4h1m3 0h1m-5 4h1m3 0h1"/>',
    notifications: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
    people: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16"/>',
    premium: '<path d="m12 2 3 6 7 1-5 5 1 8-6-4-6 4 1-8-5-5 7-1z"/>',
    visual: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    farm: '<path d="M20 14A9 9 0 0 1 10 4a9 9 0 1 0 10 10Z"/>',
    collection: '<rect x="7" y="3" width="13" height="17" rx="2"/><path d="m4 6-2 13a2 2 0 0 0 2 2l10 1m0-15 3 4-3 4-3-4z"/>',
    activity: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v4H9zM9 12l2 2 4-4M9 18h6"/>',
    community: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m1-17a3 3 0 0 1 0 6m3 11v-3a6 6 0 0 0-2-4"/>',
    appearance: '<path d="M12 3C9 8 5 11 5 15a7 7 0 0 0 14 0c0-4-4-7-7-12Z"/>',
    settings: '<path d="M4 6h16M4 12h16M4 18h16"/><rect x="7" y="4" width="4" height="4" rx="1"/><rect x="14" y="10" width="4" height="4" rx="1"/><rect x="8" y="16" width="4" height="4" rx="1"/>'
  });
  function navIcon(id) {
    return `<svg class="nav-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_ICONS[id] || NAV_ICONS.settings}</svg>`;
  }
  const navLastTab = Object.create(null);
  let expandedNavGroup = 'farm';
  let sidebarCollapsed = (() => { try { return localStorage.getItem('sailorm-sidebar-collapsed') === '1'; } catch (_e) { return false; } })();
  const interfaceUI = globalThis.ReMangaInterface?.create({ initialCollapsed: sidebarCollapsed,
    getRoute: () => localTab,
    onChange: () => { sidebarCollapsed = interfaceUI.collapsed; if (shadow && state) render(true); }
  });
  function normalizeHelperThemeName(value) {
    const raw = String(value || '');
    return HELPER_THEMES.has(raw) ? raw : (LEGACY_HELPER_THEMES[raw] || 'midnight');
  }
  let helperThemeOverride = (() => {
    try {
      const saved = localStorage.getItem('sailorm-helper-theme');
      return saved ? normalizeHelperThemeName(saved) : '';
    } catch (_error) { return ''; }
  })();
  let cardsSubTab = 'farm';
  // ===== Вкладка «Инвентарь» =====
  let invSubTab = 'cards';        // 'cards' | 'custom'
  let invCardsTab = 'overview';   // overview | same | exclusive | random
  let invRank = 'all';            // фильтр по рангу для карт
  let invSort = 'rank';           // 'rank' | 'dups' | 'title' | 'score'
  let invHideAwakened = false;    // скрыть полностью пробуждённые карты (нет свободных копий)
  let invHideEV = false;
  let invHideRE = false;          // скрыть карты ранга RE
  let invQuery = '', invTitle = 'all', invSameQuery = '', invSameTitle = 'all';
  let invBrowseRank = 'all';
  let invVisibleLimit = 80;
  const invResultBindings = new WeakSet();
  let invCraftQueue = null;       // батч-прогон кафта: { items:[{type,ids}], done, total, failed, rank }
  let invSelectedCardId = 0;      // открытая карточка-превью (клик по плитке)
  let cardInv = null;             // { checkedAt, userId, totalCards, cards:[...] } — v3-скан, живёт в памяти content
  let cardInvLoading = false;
  const inventoryViewCache=globalThis.ReMangaReadCache?new ReMangaReadCache.AccountCache():null;
  let inventoryIdentityPending=false,myUserIdRequest=null,customInvCheckedAt=0,ownedViewSequence=0;
  let invBusy = '';               // ключ активной прокачки (блокировка кнопки)
  let invMsg = null;              // {ok,msg}
  let invConfirm = null;          // {method,rank,ids} — ожидает подтверждения прокачки (модалка В расширении, не браузерный confirm)
  let invResultCard = null;       // карта, полученная после прокачки — показываем в модалке карты (как на сайте)
  let invCardList = null;         // под-вид модалки карты: {type:'wishes'|'sources', cardId, loading, items, sources, error}
  let customInv = {};             // { avatars:[...], frames:[...], ... } — владеемая кастомизация
  let customCat = 'avatars';      // 'avatars' | 'frames' | 'wallpapers' | 'theme' | 'emoji'
  let customLoading = false;
  let customBusy = 0;             // item id в процессе надевания/снятия
  let customMsg = null;           // {ok,msg}
  let bpSubTab = 'overview';
  let bpSettingsHostEl = null;
  let bpHostEl = null; // персистентный контейнер battlepass: переживает ре-рендеры/переключение вкладок, чтобы выполнение не прерывалось
  let bpIdentityError = '';
  let bpRenderGeneration = 0;
  let bpMountedSubTab='';
  let bpMountedAt=0,bpMountPending=false;
  let bpHostObserver = null;
  let panelPos = null; // {left, top} перетащенной панели; держим в памяти, т.к. панель пересобирается на каждом render()
  let mergingKey = '';
  let panelOpen = false;
  let localNavigationStarted = false;
  let interfaceRenderPending = false;
  let panelScroll = null;
  let lastPanelMarkup = '';
  let refreshSequence = 0;
  let appliedRefreshSequence = 0;
  let lastStateFingerprint = '';
  let activeTabPersistChain = Promise.resolve();
  const LAUNCHER_POS_KEY = 'sailorm-helper-launcher-position-v2';
  let launcherPos = (() => {
    try {
      const parsed = JSON.parse(localStorage.getItem(LAUNCHER_POS_KEY) || 'null');
      return Number.isFinite(parsed?.left) && Number.isFinite(parsed?.top) ? parsed : null;
    } catch (_error) { return null; }
  })();
  let launcherSuppressClick = false;
  let renderTimer = null;
  let refreshInterval = null;
  let sniperCountdownInterval = null;
  let contextLost = false;
  let panelSheet = null;         // constructable stylesheet с CSS панели — парсим ОДИН раз (styles() статичен)
  let panelStyleInline = false;  // откат: если adoptedStyleSheets не поддержан — держим <style> в innerHTML
  let activePendingPackKey = '';
  let dismissedPackKey = '';
  let selectedPackCardId = 0;
  let dismissedDropTime = 0;
  let lightningStatus = null;
  let lightningCheckBusy = false;
  let lightningStatusRequest = null;
  let lightningStatusRenderTimer = null;
  let lastLightningFetch = 0;
  let pointerHoldUntil = 0; // пока курсор зажат в панели (+грейс) — не пересобираем DOM, чтобы клик не «проглатывался» авто-рендером
  let likeStatus = null;
  let likeStatusRequest=null;
  let subscriptionStatus = null;
  let lastLikeFetch = 0;
  let shopItems = [];
  let premiumRequest=0;
  let premiumCategory = 'theme';
  let premiumUserAvatar = null;
  let viewPrivateBusy = false;    // идёт fetch данных закрытого профиля
  let viewPrivateRevealedId = ''; // id профиля, который пользователь раскрыл кнопкой «Показать профиль»
  let viewPrivateArmUid = '';     // профиль, для которого «взведён» таймер вставки кнопки
  let viewPrivateArmAt = 0;       // когда впервые увидели стену (ждём конца гидратации React перед вставкой)
  let vpState = null;             // раскрытый профиль: {uid,u,cards,friends,clubs,bookmarks,tab,container}
  let premiumUserName = null;
  let premiumObserver = null;
  let dropModalInitialized = false;
  let cardNoticeExpanded = false;
  let cardNoticeTimer = null;
  let cardNoticeKey = '';
  const localDismissedNotices = new Set();
  let cardNoticeRenderKey = '';
  let shopDecks = [];
  let shopCategory = 'active';
  let shopPage = 1;
  let shopRetryPage = 1;
  let shopHasNext = false;
  let shopLoading = false;
  let shopError = '';
  let shopRequest = 0;
  let poolRequest = 0;
  let poolLoading = false;
  let poolError = '';
  let deckPool = null;
  let viewDeckId = '';
  let packsSubTab = 'mine';    // mine | shop | sniper
  let sniperInnerTab = 'plan'; // plan | purchased
  let sniperLoading = false;
  let sniperMessage = '';
  let packSort = 'recent-desc'; // сортировка плиток без повторного запроса к серверу
  let openingPackId = '';      // id пака в процессе открытия (для disabled кнопки)
  const packPreview = globalThis.ReMangaPackPreview?.create({
    load: (deckId, accountId) => send('rh_deck_pool', { deckId, accountId }),
    getOwner: () => myUserId, getScope: () => globalThis.ReMangaApi?.documentToken?.() || '', getTheme: activeHelperTheme,
    getCover: p => packArtworkCache.get(Number(p.id)) || vpMedia(p.cover),
    onOpen: (id, count, owner) => startPackOpening(id, count, owner)
  });
  const packArtworkCache = new Map();
  const packArtworkRequests = new Map();
  let packCoverObserver=null;
  let deckBuyQty = 1;          // выбранное кол-во для покупки колоды (x1/x10/x25/x50)
  let deckBuying = false;      // идёт покупка
  let promoBusy = false;
  let promoResult = null; // { ok, msg, info, status }
  let promoHistory = [];
  let promoInput = '';
  const PROMO_STORE_KEY = 'rh-promo-history';
  // ===== Вкладка «Визуал» — только НАСТРОЙКИ; карточка гильдии инжектится ПОВЕРХ страницы гильдии =====
  let visualSubTab = 'guild';  // подвкладка «Визуал»: guild | online
  // Профильная фича «был в сети»: рамка под полосой уровня с датой/временем последнего входа.
  let poUid = '';              // id профиля, для которого сейчас показана рамка
  let poFetching = false;
  const poCache = {};          // uid -> { isOnline, lastSeen, at }
  let gpDir = '';              // dir карточки, показанной на странице сейчас
  let gpFetching = false;      // идёт загрузка данных гильдии
  let gpFailedDir = '';        // failed guild load: leave native page available
  let gpRoute = '';
  let gpCacheDir = '';         // dir последнего кэша
  let gpCache = null;          // кэш { c, members }
  let gpTab = 'about';         // подвкладка карточки: about | posts (обсуждения)
  let gpPosts = null;          // кэш постов обсуждений
  let gpPostsDir = '';         // dir, для которого загружены посты
  let gpPostsLoading = false;  // идёт загрузка постов
  let gpPostsError = '';
  let gpPostsRequest = null;
  let gpOpenPost = null;       // открытый пост (детально с комментами) | null
  let gpComments = null;       // кэш комментов открытого поста
  let gpCommentsLoading = false;
  let gpCommentsError = '';
  let gpMembersExpanded = false; // «Топ вкладчиков»: раскрыты все участники (иначе топ-12)
  let gpMemberSort = 'coins';  // 'coins' | 'roles' — активность сервер в этом API не отдаёт
  // ===== Вкладка «Люди» (поиск по нику, профиль, друзья, трейд) =====
  let peopleQuery = '';
  let peopleResults = [];      // [{id, username, tagline, is_premium, avatar, frame, main_club}]
  let peopleSelected = null;   // выбранный пользователь
  let peopleBusy = false;
  let peopleMsg = null;        // { ok, msg }
  let peopleView = 'search';   // 'search' | 'trade'
  let peopleMyCards = [];      // мои обменные карты
  let peopleTheirCards = [];   // карты выбранного пользователя
  let peopleGive = new Set();  // inventoryItemId, которые я отдаю
  let peopleWant = new Set();  // inventoryItemId, которые хочу
  let peopleComment = '';      // комментарий к обмену
  let peopleCardsBusy = false;
  let peopleMyHasMore = false, peopleTheirHasMore = false; // есть ли ещё страницы карт
  let peopleMyPage = 1, peopleTheirPage = 1;
  let peopleSort = 'new';      // 'new' | 'power' | 'rank' | 'enh'
  let peopleLoadingAll = false;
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

  // Глушим «Uncaught (in promise)» именно от НАШИХ send()-ошибок (HTTP-статусы, «Команда не выполнена»,
  // «Расширение обновилось»), если где-то забыли .catch — логируем тихо, не спамим консоль сайта.
  // Чужие/сайтовые реджекты не трогаем (не preventDefault), чтобы не маскировать реальные баги.
  window.addEventListener('unhandledrejection', event => {
    const msg = String(event?.reason?.message || event?.reason || '');
    if (/\(HTTP \d+\)|Команда не выполнена|Расширение обновилось/i.test(msg)) {
      event.preventDefault();
      showError(event.reason);
    }
  });

  // Keep the native page visible until the replacement is ready. Never detach
  // React-owned elements or leave a loading overlay on a site error page.
  syncGuildHide();
  // Данные гильдии загружаются после получения state: при выключенной новой
  // версии расширение не делает лишних запросов и не мешает запуску сайта.
  window.addEventListener('pageshow', syncGuildHide);                       // возврат из bfcache
  window.addEventListener('popstate', () => { syncGuildHide(); applyGuildCard(); applyProfileOnline(); }); // back/forward

  injectPageHook();
  setupSignalBridge();
  setupDomSignals();
  initPanel();
  window.addEventListener('resize', () => {
    if (panelOpen && panelPos) applyPanelPos(panelPos.left, panelPos.top);
    else applyLauncherPosition();
  }, { passive: true });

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
                kind: cardDrop ? 'card-notification' : 'dom',
                title: cardDrop ? 'Card notification' : 'DOM card/drop',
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
    panelScroll = globalThis.ReMangaPanelScroll?.create(shadow);
    // Защита от «проглоченного клика»: render() каждые ~3.5с полностью пересобирает shadow.innerHTML,
    // и если ре-рендер попадёт в жест клика (между pointerdown и click) — кнопка исчезает из-под курсора
    // и click не срабатывает («норма не запускается с первого раза»). Пока курсор зажат в панели и ещё
    // ~400мс после отпускания — периодический рендер пропускается (см. isInteracting). Слушатели на самом
    // shadow (переживают ре-рендеры), capture-фаза — ловят раньше любых внутренних обработчиков.
    shadow.addEventListener('pointerdown', () => { pointerHoldUntil = Date.now() + 1200; }, true);
    shadow.addEventListener('pointerup', () => { pointerHoldUntil = Date.now() + 400; }, true);
    shadow.addEventListener('pointercancel', () => { pointerHoldUntil = 0; }, true);
    document.documentElement.appendChild(root);
    await send('rh_save_settings', { settings: { siteOrigin: location.origin } }).catch(() => {});
    await refreshState(false).catch(() => {});
    // Foreground and background automation are independent user choices.
    refreshSubscription().catch(() => {});
    refreshInterval = setInterval(() => { refreshState(true).catch(() => {}); }, 3500);
    sniperCountdownInterval = setInterval(updateSniperCountdowns, 1000);
  }

  async function refreshSubscription() {
    try { subscriptionStatus = await send('rh_subscription_status'); if (panelOpen) render(true, true); } catch (_error) {}
  }

  function isInteracting() {
    if (globalThis.ReMangaPanelMotion?.active) return true;
    if (interfaceUI?.isInteracting()) return true;
    // Курсор зажат в панели (клик в процессе) — не пересобираем DOM, иначе кнопка исчезнет из-под курсора
    // и клик потеряется. Это и лечит «норму, которая не запускается с первого раза».
    if (Date.now() < pointerHoldUntil) return true;
    // a native <select> dropdown stays open only while the element is focused;
    // an auto re-render recreates it and closes it (the "висит 3 секунды и закрывается").
    // Skip render while the user interacts with any panel control (also protects typing).
    const ae = shadow && shadow.activeElement;
    return !!ae && /^(SELECT|INPUT|TEXTAREA|OPTION)$/.test(ae.tagName);
  }

  async function refreshState(preserveScroll = true) {
    const requestSequence = ++refreshSequence;
    const settingsRevision = settingsControls?.revision;
    if (localTab === 'collection' && location.hostname.endsWith('remanga.org')) getMyUserId().catch(() => {});
    const response = await send('rh_get_state');
    settingsControls?.overlay(response?.settings, settingsRevision);
    // A slower polling response must never replace a fresher snapshot. More importantly,
    // after the first navigation click this content script owns its active route: another
    // tab/profile may update storage, but it must not throw the user out of the open view.
    if (requestSequence < appliedRefreshSequence) return;
    appliedRefreshSequence = requestSequence;
    // Keep a just-selected local theme while the background state catches up.
    // This prevents the 3.5-second polling refresh from visually rolling back.
    if (helperThemeOverride && response?.settings) response.settings.helperTheme = helperThemeOverride;
    let stateChanged = true;
    try {
      const nextFingerprint = JSON.stringify(response);
      stateChanged = nextFingerprint !== lastStateFingerprint;
      lastStateFingerprint = nextFingerprint;
    } catch (_error) {}
    state = response;
    if (!localNavigationStarted) {
      localTab = state.activeTab === 'murim' ? 'city' : (state.activeTab || localTab);
      expandedNavGroup = navigationGroup(localTab).id;
    }
    rememberNavigationTab(localTab);
    normaReconcileAuto();
    syncModalState();
    syncOpenPackChoices();
    syncCardDropNotice();
    if (isInteracting()) { interfaceRenderPending = true; applyPremiumCustomization(); return; }
    // На вкладке «Батлпасс» встроенный контент рисуется императивно — не затираем его периодическим рефрешем.
    if (!interfaceRenderPending && panelOpen && localTab === 'battlepass' && shadow.querySelector('.bp-host')?.childElementCount) { applyPremiumCustomization(); return; }
    if(!interfaceRenderPending&&preserveScroll&&panelOpen&&localTab==='city'&&shadow.querySelector('.cc')){applyPremiumCustomization();return;}
    // The dust catalog contains media. Do not recreate the whole grid on the
    // generic 3.5-second state poll: repeated decoding can overload a renderer.
    if (panelOpen && localTab === 'murim' && murimSubTab === 'dust'
      && shadow.querySelector('[data-scroll-key="murim-dust-catalog"]') && !murimBusy) {
      applyPremiumCustomization();
      return;
    }
    // Stable polling no longer tears down and rebuilds the entire panel when the
    // server snapshot is byte-for-byte unchanged. This preserves focus, media and
    // open native controls and substantially lowers renderer work in a background tab.
    if (stateChanged || interfaceRenderPending || !shadow.querySelector('.shell,.launcher')) render(preserveScroll, preserveScroll);
    applyPremiumCustomization();
    if (panelOpen && localTab === 'chapters' && Date.now() - lastLightningFetch > 15000) {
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
      // Migrate legacy history only. New server receipts survive a page reload
      // until explicitly acknowledged, even when their server date is old.
      const legacy = log.filter(card => !card.notificationUuid);
      dismissedDropTime = legacy.length ? Math.max(...legacy.map(card => Number(card.time || 0))) : 0;
      dropModalInitialized = true;
      send('rh_sync_card_notifications').then(() => scheduleRefresh()).catch(() => {});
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
    if (sniperCountdownInterval) { clearInterval(sniperCountdownInterval); sniperCountdownInterval = null; }
    if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
    if (cardNoticeTimer) { clearTimeout(cardNoticeTimer); cardNoticeTimer = null; }
    if (lightningStatusRenderTimer) { clearTimeout(lightningStatusRenderTimer); lightningStatusRenderTimer = null; }
    document.getElementById('rh-card-drop-notice')?.remove();
  }

  async function send(action, payload = {}) {
    if (!extensionAlive()) { handleContextLost(); throw new Error('Расширение обновилось — обнови страницу.'); }
    let response;
    const retrySafeStatus = action === 'rh_lightning_status';
    for (let attempt = 0; ; attempt += 1) {
      try {
        response = await chrome.runtime.sendMessage({ action, ...payload });
        break;
      } catch (error) {
        const message = String(error?.message || error);
        if (/context invalidated|receiving end does not exist/i.test(message)) {
          handleContextLost();
          throw new Error('Расширение обновилось — обнови страницу.');
        }
        const channelClosed = /message port closed|message channel closed|asynchronous response.*channel closed/i.test(message);
        if (retrySafeStatus && channelClosed && attempt === 0 && extensionAlive()) {
          await new Promise(resolve => setTimeout(resolve, 250));
          continue;
        }
        if (channelClosed) throw new Error('Фоновый процесс расширения прервал ответ. Повтори проверку статуса.');
        throw error;
      }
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

  function render(preserveScroll = true, background = false) {
    if (!shadow || !state) return;
    if (background && typeof invResultCard !== 'undefined' && invResultCard && shadow.querySelector('[data-inv-result-fast]')) {
      interfaceRenderPending = true;
      return;
    }
    if (globalThis.ReMangaPanelMotion?.active) { interfaceRenderPending = true; return; }
    if (background && panelScroll?.defer(() => render(true, true))) return;
    if (!background) panelScroll?.cancel();
    if (interfaceUI?.isInteracting()) {
      if (preserveScroll) { interfaceRenderPending = true; return; }
      interfaceUI.closeFloating();
    }
    if (preserveScroll && localTab === 'city' && cityPanel?.isEditing(shadow)) return;
    // Background jobs also change the shared snapshot when this view has no
    // changes. Preserve the actual scroller, decoded covers and imperative BP DOM.
    const markup = panelOpen ? `${appShell()}${invCardModal()}${invConfirmModal()}` : launcher();
    if (background && markup === lastPanelMarkup && shadow.querySelector('.shell,.launcher')) {
      interfaceRenderPending = false;
      cityDataHealth?.paint();
      return;
    }
    interfaceRenderPending = false;
    const inventorySearch = localTab === 'inventory' && shadow.activeElement?.matches('[data-inv-search],[data-inv-same-search]')
      ? { selector: shadow.activeElement.hasAttribute('data-inv-search') ? '[data-inv-search]' : '[data-inv-same-search]', start: shadow.activeElement.selectionStart, end: shadow.activeElement.selectionEnd }
      : null;
    const previousScroll = preserveScroll
      ? shadow.querySelector('.main-scroll')?.scrollTop ?? scrollMemory[localTab] ?? 0
      : 0;
    // Сохраняем позиции вложенных скролл-контейнеров (любой элемент с data-scroll-key:
    // история лайков и любые будущие списки со своим скроллом).
    const nestedScroll = {};
    // Main content intentionally starts at the top after changing a tab, but
    // the sidebar must remain exactly where the user left it.
    for (const el of shadow.querySelectorAll('[data-scroll-key]')) {
      nestedScroll[el.getAttribute('data-scroll-key')] = el.scrollTop;
    }

    // CSS панели статичен → парсим один раз в constructable stylesheet (переживает смену innerHTML),
    // чтобы каждый render() не пересобирал/переприменял ~57КБ <style>. Откат на инлайн — если API нет.
    if (!panelSheet && !panelStyleInline) {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(styles() + (globalThis.ReMangaInterfaceStyles || ''));
        shadow.adoptedStyleSheets = [sheet];
        panelSheet = sheet;
      } catch (_e) { panelStyleInline = true; }
    }
    const cityMedia = globalThis.SailorCitySummonPanel?.captureMedia(shadow);
    shadow.innerHTML = `
      ${panelStyleInline ? `<style>${styles()}${globalThis.ReMangaInterfaceStyles || ''}</style>` : ''}
      ${markup}
    `;
    lastPanelMarkup = markup;
    globalThis.SailorCitySummonPanel?.restoreMedia(shadow, cityMedia);
    bindEvents();
    interfaceUI?.bind(shadow);
    cityDataHealth?.paint();
    if (inventorySearch) {
      const input = shadow.querySelector(inventorySearch.selector);
      input?.focus({ preventScroll: true });
      if (input && inventorySearch.start != null) input.setSelectionRange(inventorySearch.start, inventorySearch.end);
    }

    const scroll = shadow.querySelector('.main-scroll');
    if (scroll) {
      scroll.scrollTop = previousScroll;
      const restoredScroll = scroll.scrollTop;
      requestAnimationFrame(() => {
        // Never rewind a wheel/touch gesture that started after the replacement.
        if (scroll.isConnected && scroll.scrollTop === restoredScroll) scroll.scrollTop = previousScroll;
      });
    }
    const restoreNestedScroll = () => {
      for (const key in nestedScroll) {
        const el = shadow.querySelector(`[data-scroll-key="${key}"]`);
        if (el) el.scrollTop = nestedScroll[key];
      }
    };
    restoreNestedScroll();
    const restoredNested = new Map([...shadow.querySelectorAll('[data-scroll-key]')].map(el => [el, el.scrollTop]));
    requestAnimationFrame(() => {
      for (const [el, top] of restoredNested) {
        if (el.isConnected && el.scrollTop === top) el.scrollTop = nestedScroll[el.getAttribute('data-scroll-key')] ?? top;
      }
    });

    // Battlepass: персистентный хост. Создаём и монтируем ОДИН раз; при переключении вкладок
    // просто переносим сохранённый элемент обратно в слот — DOM и замыкание (а значит и идущее
    // выполнение задач) не пересоздаются и не прерываются.
    if (panelOpen && localTab === 'battlepass' && !inventoryIdentityPending && !bpIdentityError) {
      // render() затирает shadow.innerHTML вместе с инъектированным #smbp-style (базовый CSS
      // battlepass), поэтому переинъектируем его СИНХРОННО на каждом рендере вкладки — иначе
      // при переносе сохранённого хоста контент остаётся без базовых стилей (плоский/сломанный).
      try { window.SMBP && window.SMBP.injectStyles(shadow); } catch (_e) {}
      applyBattlepassTheme();
      const slot = shadow.querySelector('.bp-host-slot');
      if (slot) {
        if (!bpHostEl) {
          bpHostEl = document.createElement('div');
          bpHostEl.className = 'bp-host smbp-body';
          slot.appendChild(bpHostEl);
          bpHostObserver = new MutationObserver(records => {
            const registrationChanged = records.some(record => record.type === 'attributes' || record.target === bpHostEl
              || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1
                && (node.matches('[data-battlepass-unavailable],[data-registration]') || node.querySelector('[data-battlepass-unavailable],[data-registration]'))));
            if (registrationChanged) syncBattlepassSubtabsVisibility(battlepassHostIsUnavailable());
          });
          bpHostObserver.observe(bpHostEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-battlepass-unavailable','data-registration'] });
          mountBattlepass().catch(() => {});
        } else {
          slot.appendChild(bpHostEl);
          syncBattlepassSubtabsVisibility(battlepassHostIsUnavailable());
        }
      }
    }

    if (panelOpen && localTab === 'settings' && settingsSubTab === 'battlepass') mountBattlepassSettings();

    // Восстанавливаем позицию перетащенной панели (render пересобрал DOM и сбросил инлайн-стили).
    if (panelOpen && panelPos) applyPanelPos(panelPos.left, panelPos.top);
    if (!panelOpen) requestAnimationFrame(applyLauncherPosition);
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
      <button class="launcher" data-action="toggle" aria-label="Открыть SailorM Helper" title="SailorM Helper · перетащи в удобное место">
        ${helperLogoSvg(38, 'fab')}
      </button>
    `;
  }

  function navigationGroup(tab = localTab) {
    return NAV_GROUPS.find(group => group.tabs.some(([id]) => id === tab)) || NAV_GROUPS[0];
  }

  function rememberNavigationTab(tab) {
    const group = navigationGroup(tab);
    if (group.tabs.some(([id]) => id === tab)) navLastTab[group.id] = tab;
  }

  function navigationTarget(group) {
    const remembered = navLastTab[group.id];
    const tabs = interfaceUI?.ordered(`children:${group.id}`, group.tabs, tab => tab[0]) || group.tabs;
    return group.tabs.some(([id]) => id === remembered) ? remembered : tabs[0][0];
  }

  function navigationGroupButton(group) {
    const active = group.id === navigationGroup().id;
    const expanded = expandedNavGroup === group.id;
    const tabs = interfaceUI?.ordered(`children:${group.id}`, group.tabs, tab => tab[0]) || group.tabs;
    return `
      <div class="side-nav-group ${active ? 'active' : ''} ${expanded ? 'expanded' : ''}" data-ui-sort-item data-ui-scope="groups" data-ui-key="${group.id}">
        <div class="side-nav-row"><button class="side-tab ${active ? 'active' : ''}" ${group.tabs.length === 1 ? `data-tab="${group.tabs[0][0]}"` : ''} data-nav-group="${group.id}" aria-label="${escapeAttr(group.title)}" aria-expanded="${expanded}" ${group.tabs.length > 1 ? `aria-controls="nav-sub-${group.id}"` : ''} data-ui-tooltip="${sidebarCollapsed ? escapeAttr(group.title) : ''}">
          <span class="nav-icon">${navIcon(group.id)}</span>
          <span class="nav-copy"><b>${escapeHtml(group.title)}</b><small>${escapeHtml(group.subtitle)}</small></span>
          ${group.tabs.length > 1 ? '<i class="nav-chevron" aria-hidden="true">›</i>' : ''}
        </button>${interfaceUI?.arrows('groups', group.id) || ''}</div>
        ${expanded && group.tabs.length > 1 ? `<nav class="side-subnav" id="nav-sub-${group.id}" role="group" aria-label="${escapeAttr(group.title)}">
          ${tabs.map(([id, label]) => `<div class="side-subrow" data-ui-sort-item data-ui-scope="children:${group.id}" data-ui-key="${id}"><button class="side-subtab ${localTab === id ? 'active' : ''}" data-tab="${id}" aria-label="${escapeAttr(label)}" data-ui-tooltip="${sidebarCollapsed ? escapeAttr(label) : ''}" aria-current="${localTab === id ? 'page' : 'false'}">${navIcon(id)}<span class="nav-sub-label">${escapeHtml(label)}</span></button>${interfaceUI?.arrows(`children:${group.id}`, id) || ''}</div>`).join('')}
        </nav>` : ''}
      </div>`;
  }

  function appShell() {
    return `
      <section class="shell theme-${activeHelperTheme()} ${sidebarCollapsed ? 'collapsed' : ''} ${interfaceUI?.editing ? 'ui-editing' : ''}" data-ui-route="${localTab}">
        <aside class="sidebar ${sidebarCollapsed ? 'collapsed' : ''}">
          <div class="brand">
            <div class="brand-mark">${helperLogoSvg(42, 'brand')}</div>
            <div class="brand-copy">
              <b>SailorM Helper</b>
              <span>${escapeHtml(getHostLabel())}</span>
            </div>
            <button class="close" data-action="toggle" aria-label="Закрыть Helper">×</button>
          </div>
          <div class="sidebar-scroll" data-scroll-key="sidebar">
          <div class="side-group">
            <span class="side-label">Разделы</span>
            ${sidebarCollapsed ? '' : subscriptionBadge()}
            <div class="side-nav-list">${(interfaceUI?.ordered('groups', NAV_GROUPS) || NAV_GROUPS).map(navigationGroupButton).join('')}</div>
          </div>
          </div>
          <div class="sidebar-foot">
            <button type="button" data-ui-edit-nav aria-pressed="${interfaceUI?.editing || false}" data-ui-tooltip="Порядок разделов: перетаскивание, кнопки ↑ ↓ или Alt + стрелки" aria-label="${interfaceUI?.editing ? 'Закончить настройку меню' : 'Настроить порядок меню'}"><span aria-hidden="true">⇅</span><span class="ui-foot-label">${interfaceUI?.editing ? 'Готово' : 'Порядок'}</span></button>
            ${interfaceUI?.editing ? '<button type="button" class="ui-nav-reset" data-ui-reset-nav aria-label="Сбросить порядок вкладок" title="Сбросить порядок">↺</button>' : ''}
            <button class="collapse" data-action="collapse-sidebar" data-ui-tooltip="${sidebarCollapsed ? 'Развернуть меню' : 'Свернуть до иконок'}" aria-label="${sidebarCollapsed ? 'Развернуть панель' : 'Свернуть панель'}">${sidebarCollapsed ? '»' : '«'}</button>
          </div>
        </aside>
        <section class="workspace">
          <header class="workspace-head">
            <div>
              <span class="ui-eyebrow">${escapeHtml(navigationGroup().title)}</span>
              <div class="ui-page-title"><h2>${escapeHtml(tabTitle())}</h2><button type="button" class="ui-help" data-ui-help="${escapeAttr(tabSubtitle())}" aria-label="О разделе">?</button></div>
            </div>
            <div class="ui-head-actions">${cityDataHealth?.markup()||''}<span class="ui-version">v${chrome.runtime.getManifest().version}</span><button type="button" class="ui-theme-shortcut" data-ui-open-themes aria-label="Выбрать тему"><i class="ui-theme-dot"></i><span class="ui-theme-name">Оформление</span></button><button type="button" class="close" data-ui-close aria-label="Закрыть Helper">×</button></div>
          </header>
          <main class="main-scroll" data-scroll-lock>
            ${runningPanel()}
            ${localTab === 'chapters' ? chaptersTab() : ''}
            ${localTab === 'likes' ? likesTab() : ''}
            ${localTab === 'cards' ? cardsTab() : ''}
            ${localTab === 'inventory' ? inventoryTab() : ''}
            ${localTab === 'battlepass' ? battlepassTab() : ''}
            ${localTab === 'packs' ? packsTab() : ''}
            ${localTab === 'premium' ? premiumTab() : ''}
            ${localTab === 'city' ? (cityPanel?.render() || '<div class="card">City Cards не загрузился. Обновите расширение и страницу.</div>') : ''}
            ${localTab === 'code' ? codeTab() : ''}
            ${localTab === 'people' ? peopleTab() : ''}
            ${localTab === 'notifications' ? (notificationPanel?.view() || '<div class="empty">Модуль уведомлений не загрузился. Обнови расширение и страницу.</div>') : ''}
            ${localTab === 'visual' ? visualTab() : ''}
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
      inventory: 'Инвентарь',
      battlepass: 'Battlepass',
      packs: 'Паки',
      premium: 'Premium+',
      city: 'City Cards · Город карт',
      code: 'Промокоды',
      people: 'Люди',
      notifications: 'Уведомления',
      visual: 'Визуал',
      settings: 'Настройки'
    }[localTab] || 'Helper';
  }

  function tabSubtitle() {
    return {
      chapters: 'Дневная норма молний: чтение глав и комментарии. Сброс и автозапуск — в 00:00 МСК.',
      likes: 'Ставит лайки открытым главам (закрытые/платные пропускаются).',
      cards: 'Чтение глав с проверкой инвентаря на появление новых карт.',
      inventory: 'Карты (сортировка, дубли, фильтр по рангу, прокачка 3 способами) и кастомизация.',
      battlepass: 'Автоматизация задач и мини-игр battlepass.',
      packs: 'Открытие доступных паков и выбор получаемой карты.',
      premium: 'Надевай любую тему/фон из магазина — визуально, только для себя.',
      city: 'Город, экспедиции, лаборатория, награды и бои нового события ReManga.',
      code: 'Активация промокодов ReManga и проверка кодов из их Telegram.',
      people: 'Поиск людей по нику: профиль, заявка в друзья, обмен картами.',
      notifications: 'Очистка уведомлений текущего аккаунта на сайте: обновления глав, социальное и важное.',
      visual: 'Настройки показа. Карточка гильдии рендерится ПОВЕРХ страницы гильдии — тут только включатель и сторона.',
      settings: 'Настройки сохраняются сразу после изменения.'
    }[localTab] || '';
  }

  function runLabel() {
    const running = state.running;
    if (!running) return 'Готово';
    if (running.type === 'lightning') return normaRunProgress(running).label;
    const name = running.type === 'cards' ? 'Фарм' : running.type === 'likes' ? 'Лайки' : 'Чтение';
    if (running.untilCard) return `${name} ${running.done || 0}/${running.total || '?'} до карты`;
    return `${name} ${running.done || 0}/${running.total || 0}`;
  }
  // Прогресс идущей НОРМЫ по фазам. Раньше бар делил `done/total` = главы/250, где 250 —
  // потолок-ПРЕДОХРАНИТЕЛЬ (не цель): реальный конец чтения — ПЛАТО награды (~8–20 начислений,
  // ≈40–120 глав). Из-за этого во время фазы комментов бар замерзал на ~16% (39/250), хотя чтение
  // уже исчерпано и идут комменты 4/10. Теперь фаза-зависимо: чтение — неопределённая полоса
  // (конец заранее неизвестен), комментарии — определённая X/Y.
  function normaRunProgress(r) {
    if (r?.status === 'stopping') {
      return { label: 'Норма · останавливается…', pct: null };
    }
    const cur = String(r.current || '');
    const commentsTarget = Number(state.settings?.commentsCount ?? 0);
    if (r?.phase === 'comments-cleanup') {
      const total = Number(r.total || 0), done = Number(r.done || 0);
      return {label:`Норма · очистка комментариев${total ? ` ${done}/${total}` : ''}`,pct:total > 0 ? Math.round(done / total * 100) : null};
    }
    if (r?.phase === 'comments-settlement') {
      const receipt = cur.match(/(\d+)\s*\/\s*(\d+)/);
      return { label: `Норма · сверка начислений комментариев ${receipt ? `${receipt[1]}/${receipt[2]}` : ''}`.trim(), pct: null };
    }
    if (r?.phase === 'comments' || /комментар/i.test(cur)) {
      const m = cur.match(/(\d+)\s*\/\s*(\d+)/);
      const done = Number.isFinite(Number(r.done)) ? Number(r.done) : (m ? Number(m[1]) : Number(state.lightning?.commentsDone || 0));
      const total = Number(r.total || (m ? Number(m[2]) : commentsTarget));
      const pct = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : null;
      const seconds = r.nextActionAt ? Math.max(0, Math.ceil((Number(r.nextActionAt) - Date.now()) / 1000)) : 0;
      const countdown = seconds > 0 ? ` · следующий через ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
      return { label: `Норма · комментарии ${done}/${total || '?'}${countdown}`, pct };
    }
    // чтение / подбор глав: конец = плато награды, число глав до него неизвестно → неопределённо
    const done = Number(r.done || 0);
    return { label: `Норма · чтение${done ? ` · ${done} гл.` : ''}`, pct: null };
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
    const r = state.running;
    if (!r) return '';
    let pct, label;
    if (r.type === 'lightning') {
      const np = normaRunProgress(r);
      pct = np.pct; label = np.label;
    } else {
      const total = Number(r.total || 0);
      const done = Number(r.done || 0);
      pct = total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : null;
      label = runLabel();
    }
    // Определённый прогресс, если знаем цель; иначе — бегущая «неопределённая» полоса (чтение до плато, подбор глав).
    const bar = pct != null
      ? `<div class="now-bar"><i style="width:${pct}%"></i></div>`
      : `<div class="now-bar indet"><i></i></div>`;
    // ETA — только для чистого чтения-фарма (известная цель по главам). У нормы конец чтения = плато награды,
    // число глав до него неизвестно → ETA была бы вымышленной (считала бы до потолка 250), поэтому не показываем.
    let eta = '';
    if (r.type === 'reading' && Number(r.total) > 0 && Number(r.done) < Number(r.total) && /глав/i.test(String(r.current || ''))) {
      const secs = Math.round((Number(r.total) - Number(r.done)) * 0.6);
      eta = secs >= 90 ? `~${Math.round(secs / 60)} мин` : `~${Math.max(1, secs)} сек`;
    } else if (r.type === 'lightning' && r.phase === 'comments' && Number(r.total) > Number(r.done)) {
      const cooldownMs = 60000; // фиксированный кулдаун комментариев: 1 минута
      const remaining = Math.max(0, Number(r.total) - Number(r.done));
      const finishAt = Math.max(Date.now(), Number(r.nextActionAt || Date.now())) + Math.max(0, remaining - 1) * cooldownMs;
      eta = `~${Math.max(1, Math.ceil((finishAt - Date.now()) / 60000))} мин до публикации комментариев`;
    }
    return `
      <section class="now">
        <div class="now-head">
          <span class="now-dot"></span>
          <b>${escapeHtml(label)}</b>
          ${eta ? `<em class="now-eta">${escapeHtml(eta)}</em>` : ''}
          ${pct != null ? `<em class="now-pct">${pct}%</em>` : '<em class="now-pct dim">выполняется…</em>'}
        </div>
        <span class="now-cur">${escapeHtml(r.current || 'Выполняется фоновая операция')}</span>
        ${bar}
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

  // Стат-бокс с прогресс-баром внизу. opts: { pct: 0..100|null, tone: 'accent'|null, done: bool }
  function normaStatBox(title, value, subtitle, opts = {}) {
    const pct = opts.pct == null ? null : Math.max(0, Math.min(100, Math.round(opts.pct)));
    const cls = ['stat-box'];
    if (opts.tone) cls.push(opts.tone);
    if (opts.done) cls.push('done');
    const bar = pct == null ? '' : `<div class="stat-bar"><i style="width:${pct}%"></i></div>`;
    return `
      <div class="${cls.join(' ')}">
        <span>${escapeHtml(title)}</span>
        <b>${escapeHtml(value)}</b>
        <small>${escapeHtml(subtitle || '')}</small>
        ${bar}
      </div>
    `;
  }

  function normaDisplayDay(now = Date.now()) {
    return new Date(now + 3 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function chaptersTab() {
    const settings = state.settings;
    const ls = lightningStatus || {};
    const commentsTarget = Number(settings.commentsCount ?? 0);
    const chaptersTarget = Number(ls.chaptersTarget ?? settings.dailyChaptersTarget ?? 250);
    // Use the same 00:00 MSK boundary as the worker and billing audit.
    const mskToday = normaDisplayDay();
    // Два источника обновляются РАЗНОЙ частотой: state.lightning — каждые 3.5с (refreshState),
    // а lightningStatus (ls, тяжёлый — пагинирует транзакции) — редко. На смене MSK-суток они
    // рассинхронятся → раньше ловили ЛОЖНЫЙ лок «готово» при 0/10 (вчерашний ls.normaDone). Поэтому:
    //  • dayFresh — свежесть state.lightning (флаги/счётчики, сбрасываются в 00:00 МСК);
    //  • lsFresh — свежесть ls: бэкенд штампует ls.day = свой MSK-день; протухший ls игнорируем целиком.
    const dayFresh = state.lightning?.day === mskToday;
    const lsFresh = ls.day ? (ls.day === mskToday) : dayFresh;
    const today = (lsFresh && ls.today && ls.today.ok) ? ls.today : null;
    const ledgerScan = lsFresh ? (ls.today || null) : null;
    const ledgerIncomplete = Boolean(ledgerScan && ledgerScan.ok === false);
    const chaptersToday = Math.max(lsFresh ? Number(ls.chaptersToday ?? 0) : 0,
      dayFresh ? Number(state.lightning?.chapterIdsToday?.length || 0) : 0);
    // Комментарии сегодня: транзакции type26 (если ls свежий) ИЛИ сегодняшний локальный счётчик (если
    // день свежий) — берём максимум, чтобы сразу после постинга не мигало «не готово» до крон-начисления,
    // но на новом дне (счётчик сброшен вместе с днём) НЕ тянуть вчерашние 10/10.
    const commentsSubmitted = Math.max(
      today ? Number(today.commentEvents || 0) : 0,
      dayFresh ? Number(state.lightning?.commentsDone || 0) : 0
    );
    const commentsDone = today?.ok ? Number(today.commentEvents || 0) : 0;
    // Чтение «исчерпано» = подтверждённое плато, пойманное СЕГОДНЯ. Один сохранённый флаг не является
    // доказательством: раньше он мог появиться из-за задержки начисления и пережить перезапуск.
    // Поэтому локальный флаг принимаем только вместе с хотя бы одним реальным начислением type=27
    // из сегодняшней истории. Это также сразу разблокирует интерфейс до ответа фоновой сверки.
    const readingEvents = today ? today.readingEvents : 0;
    const readingSum = today ? today.readingSum : 0;
    const readingRate = readingEvents > 0 ? Number(readingSum / readingEvents).toFixed(1).replace(/\.0$/, '') : '';
    const commentRate = today && Number(today.commentEvents || 0) > 0
      ? Number(Number(today.commentSum || 0) / Number(today.commentEvents)).toFixed(1).replace(/\.0$/, '')
      : '';
    const verifiedRateText = ledgerIncomplete
      ? `Billing проверен не полностью: ${ledgerScan.source?.stopReason === 'page-limit' ? 'достигнут предел страниц' : 'ответ истории неполный'}. Выполнение нормы не подтверждается.`
      : today && (readingEvents > 0 || Number(today.commentEvents || 0) > 0)
      ? `По billing сегодня: чтение <b>${readingEvents} начислений = ${readingSum} ⚡${readingRate ? ` (по ${readingRate} ⚡)` : ''}</b>; комментарии <b>${Number(today.commentEvents || 0)} начислений = ${Number(today.commentSum || 0)} ⚡${commentRate ? ` (по ${commentRate} ⚡)` : ''}</b>.`
      : 'Ставки берутся из billing после первого начисления; журнал может обновляться с задержкой.';
    const readingHasLedgerEvidence = Boolean(today?.ok) && Number(readingEvents || 0) > 0;
    const readingExhausted = dayFresh && readingHasLedgerEvidence
      && Boolean(state.lightning?.readingPlateau || state.lightning?.lightningCapReached);
    const readingSafetyReached = dayFresh && !readingExhausted
      && Boolean(state.lightning?.readingSafetyReached || (chaptersTarget > 0 && chaptersToday >= chaptersTarget));
    const creditPending = dayFresh ? state.lightning?.readingCreditPending : null;
    const readingCompletionText = readingExhausted
      ? `награда исчерпана (${readingEvents} начислений · ${readingSum} ⚡)`
      : creditPending
        ? `чтение принято, начисление не подтверждено; ${creditPending.expired ? 'нужна проверка сервера' : 'фоновая сверка раз в 3 минуты'}`
      : readingSafetyReached
        ? `защитный предел ${chaptersTarget} глав, billing пока не начислил чтение (${readingEvents} начислений · ${readingSum} ⚡)`
        : `плато не подтверждено (${readingEvents} начислений · ${readingSum} ⚡)`;
    const latestReading = ledgerScan?.source?.latestReadingDay
      && (ledgerScan.source.latestReadingDay !== ledgerScan.day || Number(ledgerScan.source.latestReadingAmount || 0) > 0)
      ? `Последнее начисление чтения: +${Number(ledgerScan.source.latestReadingAmount || 0)} ⚡ за ${String(ledgerScan.source.latestReadingDay).split('-').reverse().join('.')}.`
      : '';
    const estimate = Number(ls.estimate ?? 0);
    const mult = lsFresh ? (ls.multiplier || {}) : {};
    const multTotal = Number(mult.total || 1);
    const rewardForecast = ReMangaNormaRewards.forecast({ today, day: mskToday, multiplier: mult,
      commentsTarget, readingEnabled: chaptersTarget > 0, readingDone: readingExhausted, balance: lsFresh ? ls.balance : null });
    const estimateReal = rewardForecast.total;
    const formatMult = value => Number(Number(value || 1).toFixed(4)).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
    const multTxt = multTotal > 1
      ? ` · ×${multTotal} (гильдия ×${mult.guild}${mult.isPremium ? ' · подписка ×2' : ''})`
      : '';
    const earned = ls.earnedToday;
    const signedLightning = value => `${Number(value) > 0 ? '+' : ''}${Number(value || 0)}`;
    const normDate = /^\d{4}-\d{2}-\d{2}$/.test(String(today?.day || ''))
      ? today.day.split('-').reverse().join('.')
      : 'день нормы';
    const giftLabel = Number(today?.giftEvents || 0) > 0
      ? ` · 🎁 ${signedLightning(today.giftSum)} / ${today.giftEvents}`
      : '';
    const sub = today
      ? `Приход ${signedLightning(today.creditedTotal ?? (Number(today.readingSum || 0) + Number(today.commentSum || 0) + Number(today.giftSum || 0)))}⚡ · 📖 ${signedLightning(today.readingSum)}/${today.readingEvents} · 💬 ${signedLightning(today.commentSum)}/${today.commentEvents}${giftLabel}`
      : (earned != null && lsFresh ? `+${earned} ⚡ сегодня${multTxt}` : `≈${estimateReal} ⚡ норма${multTxt}`);
    // Лог прихода молний: свежие начисления за сегодня, как в леджере.
    const logRows = Array.isArray(today?.credits) ? today.credits.filter(row => Number.isFinite(Number(row.am)) && Number(row.am) > 0) : [];
    const logTypeIcons = { 26: '💬', 27: '📖', 28: '🚪', 5: '🚪', 34: '🃏', 6: '🧾', 1: '💠', 2: '💠', 4: '💳' };
    const logTime = iso => { const raw = String(iso || ''); const d = Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(raw) ? raw : raw + 'Z'); return Number.isNaN(d) ? '--:--' : new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
    const logBox = logRows.length
      ? `<section class="panel-card"><div class="section-head"><div><h3>Лог прихода молний</h3></div><span class="muted small">${logRows.length} начисл. за ${normDate}</span></div><div class="ll-log">${logRows.map(r => `<span class="ll-row" title="${escapeHtml(logTypeIcons[Number(r.ty)] || '⚡')} начисление"><b>${logTime(r.t)}</b><i>${logTypeIcons[Number(r.ty)] || '⚡'}</i><b class="ll-amt">${signedLightning(r.am)}⚡</b></span>`).join('')}</div></section>`
      : '';
    // Норма «готова» = чтение исчерпано (плато сегодня) И комменты сегодня добраны. БЕЗ ставки на кэш
    // ls.normaDone — он мог протухнуть на смене суток и залочить норму нового дня при 0 комментах.
    // Защитный предел — не выполненная ежедневка. Он лишь останавливает автоматическое
    // чтение, чтобы ошибка начислений не превратилась в бесконечный прогон глав.
    const chaptersOk = readingExhausted;
    const commentsOk = commentsTarget > 0 ? Boolean(today?.ok && Number(today.commentEvents || 0) >= commentsTarget) : true;
    const lockedManual = dayFresh && Boolean(state.lightning?.lockedManual);
    const normaLocked = lockedManual || (chaptersOk && commentsOk);
    const loginRewardConfirmed = Boolean(today?.day === mskToday && Number(today?.giftByType?.['28'] || 0) > 0);
    const waitingLogin = !loginRewardConfirmed && !normaLocked;
    const serverDone = !lockedManual && chaptersOk && commentsOk;
    const verifiedAt = Number(ls.serverVerifiedAt || 0);
    const verifiedTime = verifiedAt
      ? new Date(verifiedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      : '';
    const proofLabel = ls.completionProofSource === 'profile-sync' ? ' · синхронизировано с другим профилем' : '';
    const commentsPct = commentsTarget > 0 ? (commentsDone / commentsTarget) * 100 : 100;
    // Until the reading plateau is verified, its percentage is unknown. Show
    // real chapters/receipts instead of treating every unfinished read as 0%.
    const parts = [];
    if (chaptersTarget > 0) parts.push(chaptersOk ? 1 : 0);
    if (commentsTarget > 0) parts.push(Math.min(1, commentsDone / commentsTarget));
    const overallPct = parts.length ? Math.round(parts.reduce((a, b) => a + b, 0) / parts.length * 100) : 100;
    const autoOn = settings.normaAuto === true;
    const busy = state.running?.type === 'lightning';
    const readingUnderway = !chaptersOk && (chaptersToday > 0 || readingEvents > 0);
    const progressSummary = readingUnderway
      ? `Чтение: ${chaptersToday} гл. · ${readingEvents} начисл.${commentsTarget > 0 ? ` · комментарии ${commentsDone}/${commentsTarget}` : ''}`
      : `Готовность: ${overallPct}%`;
    const stopping = busy && state.running?.status === 'stopping';
    const pendingVerification = Boolean((creditPending && !creditPending.expired) || (dayFresh && state.lightning?.commentSettleFollowup));
    return `
      <section class="overview">
        ${normaStatBox('Баланс молний', lsFresh && ls.balance != null ? `${ls.balance} ⚡` : '—', sub, { tone: 'accent' })}
        ${today
          ? normaStatBox('Молнии за чтение', `${readingSum} ⚡`, readingExhausted ? `✓ исчерпано · ${readingEvents} нач. · ${chaptersToday} гл.` : creditPending ? `${chaptersToday} гл. принято · ${creditPending.expired ? 'начисление не подтверждено' : 'жду начисления'}` : readingSafetyReached ? `⚠ ${chaptersToday} гл. · начисл. нет` : `${readingEvents} нач. · ${chaptersToday} гл.`, readingExhausted ? { pct: 100, done: true } : {})
          : normaStatBox('Главы сегодня', readingExhausted ? `${chaptersToday}` : `${chaptersToday} / ${chaptersTarget}`, readingExhausted ? '✓ награда за чтение исчерпана' : (readingSafetyReached ? '⚠ предел достигнут, сервер награду не подтвердил' : `прочитано ~${chaptersToday}`), readingExhausted ? { pct: 100, done: true } : {})}
        ${normaStatBox('Комментарии', `${commentsDone} / ${commentsTarget}`, commentsTarget > 0 ? (commentsOk ? `✓ готово · опубл. ${commentsSubmitted}` : `опубл. ${commentsSubmitted} · жду начисл.`) : 'выкл.', { pct: commentsPct, done: commentsOk })}
        ${normaStatBox('Награда за норму', `${rewardForecast.approximate ? '≈' : '+'}${estimateReal} ⚡`, `чтение ${rewardForecast.reading} · комментарии ${rewardForecast.comments} · вход ${rewardForecast.login}`, { done: rewardForecast.complete })}
        ${normaStatBox('Баланс после нормы', rewardForecast.balanceAfter == null ? '—' : `${rewardForecast.approximate ? '≈' : ''}${rewardForecast.balanceAfter} ⚡`, rewardForecast.verified ? `Получено ${rewardForecast.earned} ⚡ · осталось ${rewardForecast.approximate ? '≈' : ''}${rewardForecast.remaining} ⚡` : 'Ожидаю подтверждённые начисления за сегодня')}
      </section>
      ${settings.hideNormaLog ? '' : logBox}
      ${!settings.hideNormaMult ? `<div class="norma-mult">${mult.ok ? `⚡ Главная гильдия${mult.guildName ? ` «${escapeHtml(mult.guildName)}»` : ''}: уровень ×${formatMult(mult.level)} · регрессия ×${formatMult(mult.regression)} · перки ×${formatMult(mult.perks)} → <b>×${formatMult(mult.guild)}</b> · подписка ×${formatMult(mult.sub)} → итого <b>×${formatMult(multTotal)}</b>` : '⚡ Баффы ещё не подтверждены — прогноз предварительный.'}</div>` : ''}
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Запуск дневной нормы</h3><p>${normaLocked ? 'Норма на сегодня выполнена.' : waitingLogin ? 'Ожидаю награду за вход за текущий день МСК.' : readingSafetyReached ? 'Чтение остановлено предохранителем, плато не подтверждено.' : progressSummary}</p></div>
          ${normaLocked
            ? '<span class="norma-badge done">✓ готово</span>'
            : waitingLogin ? '<span class="norma-badge">Ожидание входа</span>' : readingSafetyReached
              ? '<span class="norma-badge warn">⚠ не подтверждено</span>'
              : `<span class="norma-badge">${readingUnderway ? (busy ? 'В процессе' : 'Не завершено') : `${overallPct}%`}</span>`}
        </div>
        ${normaLocked ? `<div class="norma-lock">🔒 Автоматический запуск нормы приостановлен до завтра${lockedManual ? ' (отмечено вручную)' : ' — дневная норма уже выполнена'}. Ручной запуск доступен.${lockedManual ? ' <button class="link" data-action="norma-unlock">Разблокировать</button>' : ''}</div>` : ''}
        <div class="action-row">
          <button class="primary" data-action="run-lightning" ${busy || !loginRewardConfirmed ? 'disabled' : ''}>${normaLocked ? 'Запустить вручную' : 'Запустить норму'}</button>
          <button data-action="run-comments" ${!loginRewardConfirmed || commentsOk || lockedManual || busy ? 'disabled' : ''}>Только комментарии</button>
          <button data-action="run-chapters" ${!loginRewardConfirmed || chaptersOk || readingSafetyReached || lockedManual || busy ? 'disabled' : ''}>${readingSafetyReached && !chaptersOk ? 'Предел чтения достигнут' : 'Только чтение'}</button>
          ${readingSafetyReached && !chaptersOk && chaptersTarget < 400 ? `<button class="ghost" data-action="norma-reading-extend" ${!loginRewardConfirmed || lockedManual || busy ? 'disabled' : ''}>Продолжить чтение (+${Math.min(100, 400 - chaptersTarget)} глав · до ${Math.min(400, chaptersTarget + 100)})</button>` : ''}
          ${readingSafetyReached && !chaptersOk && chaptersTarget >= 400 ? '<span class="muted small">Достигнут абсолютный дневной предел 400 глав; продолжение недоступно.</span>' : ''}
          <button class="danger" data-action="stop" ${(busy || pendingVerification || state.resumeRun?.type === 'lightning') && !stopping ? '' : 'disabled'}>${stopping ? 'Остановка…' : 'Стоп'}</button>
        </div>
        <label class="check"><input type="checkbox" data-setting="normaAuto" ${autoOn ? 'checked' : ''}> ⚡ Авто-норма — запускает норму раз в день при открытой вкладке ReManga, включая неактивную</label>
        <label class="check"><input type="checkbox" data-setting="normaAutoBg" ${settings.normaAutoBg === true ? 'checked' : ''}> 🌙 Фоновая авто-норма — продолжает чтение и комментарии без открытой вкладки ReManga</label>
        ${normaLocked ? '' : '<button class="ghost" data-action="norma-lock-set" style="margin-top:8px">Отметить норму выполненной</button>'}
      </section>
      ${settings.hideNormaServerCard ? '' : `<section class="panel-card norma-server-card ${serverDone ? 'is-done' : ''}">
        <div class="norma-server-copy">
          <strong>${serverDone ? '✓ Ежедневка выполнена' : 'Ежедневка ещё не выполнена'}</strong>
          <span>${ls.serverCheckOk && verifiedTime
            ? `Проверено ${verifiedTime}: чтение — ${readingCompletionText} · 💬 ${commentsDone}/${commentsTarget}`
            : 'Нет свежего ответа — «Проверить».'}</span>
        </div>
        <button data-action="norma-check" ${lightningCheckBusy ? 'disabled' : ''}>${lightningCheckBusy ? 'Проверяю…' : 'Проверить'}</button>
      </section>`}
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
    if (state.settings?.hideLikesHistory) return '';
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
    if (state.settings?.hidePromoHistory) return '';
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
      const res = await apiFetch(location.origin + '/api/billing/promo-codes/', {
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

  // ===== Вкладка «Люди»: поиск по нику → профиль → друзья/трейд/профиль =====
  // API origin-aware (location.origin проксирует к бэку), куки + X-CSRFToken для POST (как murim).
  let myUserId = 0;
  let myUserIdCheckedAt = 0;
  function rhCsrf() { return document.cookie.match(/(?:^|; )csrftoken=([^;]+)/)?.[1] || ''; }
  async function rhApi(path, { method = 'GET', body } = {}) {
    const res = await apiFetch(location.origin + path, {
      method, credentials: 'include',
      headers: { Accept: 'application/json', ...(body != null ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-CSRFToken': rhCsrf() } : {}) },
      body: body != null ? JSON.stringify(body) : undefined
    });
    let data = null; try { data = await res.json(); } catch (_) {}
    return { status: res.status, ok: res.ok, data };
  }
  // Вытаскивает читаемый текст из ЛЮБОЙ формы ошибки ReManga/DRF:
  // "текст" | {detail} | {msg} | {message} | [{message}] | {field:["e1","e2"]} | "['Питон-список']".
  function apiErrText(data, status) {
    const pick = v => {
      if (v == null) return '';
      if (typeof v === 'string') return v;
      if (Array.isArray(v)) return v.map(pick).filter(Boolean).join('; ');
      if (typeof v === 'object') {
        if (v.message != null) return pick(v.message);
        if (v.detail != null) return pick(v.detail);
        if (v.msg != null) return pick(v.msg);
        return Object.values(v).map(pick).filter(Boolean).join('; ');
      }
      return String(v);
    };
    let s = pick(data?.detail ?? data?.msg ?? data?.message ?? data?.error ?? data?.errors ?? data);
    // Реманга иногда заворачивает питоновский список в строку: "['Текст']" → "Текст".
    s = String(s || '').replace(/^\s*\[\s*['"]?/, '').replace(/['"]?\s*\]\s*$/, '').trim();
    return s || `Ошибка сервера (${status || '?'})`;
  }
  function mediaUrl(p) { return !p ? '' : (/^https?:/.test(p) ? p : location.origin + p); }
  async function getMyUserId(force = false) {
    if (myUserId && !force && Date.now() - myUserIdCheckedAt < 30000) return myUserId;
    if(myUserIdRequest)return myUserIdRequest;
    const request=(async()=>{
      const previousId=myUserId,r=await rhApi('/api/v2/users/current/');
      const currentId=r.ok?Number((r.data?.content||r.data)?.id||0):0;
      if(!currentId){myUserId=0;myUserIdCheckedAt=0;cardInv=null;customInv={};throw Error(apiErrText(r.data,r.status));}
      myUserId=currentId;myUserIdCheckedAt=Date.now();
      if(previousId!==currentId){
        invQuery=invSameQuery='';invTitle=invSameTitle=invBrowseRank=invRank='all';invVisibleLimit=80;
        cardInv=null;customInv={};customInvCheckedAt=0;bpHostEl=null;bpSettingsHostEl=null;bpMountedSubTab='';bpMountedAt=0;bpMountPending=false;bpRenderGeneration++;invConfirm=null;invSelectedCardId=0;invResultCard=null;window.SMBP?.invalidateViewCache?.();
      }
      return currentId;
    })();
    myUserIdRequest=request;
    try{return await request;}catch(error){myUserId=0;myUserIdCheckedAt=0;cardInv=null;customInv={};throw error;}finally{if(myUserIdRequest===request)myUserIdRequest=null;}
  }
  async function enterOwnedView(tab){
    const sequence=++ownedViewSequence;
    if(tab==='battlepass')bpIdentityError='';
    inventoryIdentityPending=true;if(tab==='inventory'||tab==='packs')render(true);
    try{
      const uid=await getMyUserId(true);if(localTab!==tab||sequence!==ownedViewSequence)return;
      if(tab==='inventory'){
        if(invSubTab==='cards'&&!cardInv){const saved=await inventoryViewCache?.read(uid,'cards');if(myUserId!==uid||sequence!==ownedViewSequence)return;cardInv=saved||null;}
        if(invSubTab==='custom'&&!customInv[customCat]){const saved=await inventoryViewCache?.read(uid,'custom');if(myUserId!==uid||sequence!==ownedViewSequence)return;if(saved){customInv=saved.buckets;customInvCheckedAt=saved.checkedAt;}}
        inventoryIdentityPending=false;render(true,true);
        if(invSubTab==='cards'&&(!cardInv||Date.now()-cardInv.checkedAt>60000))scanInventoryCards(true).catch(showError);
        if(invSubTab==='custom'&&(!customInv[customCat]||Date.now()-customInvCheckedAt>60000))loadCustomInv(customCat,true).catch(showError);
      }else if(tab==='packs'){
        inventoryIdentityPending=false;render(true,true);
        if(packsSubTab==='mine'&&(Number(state.packsAccountId)!==uid||Date.now()-Number(state.packsCheckedAt||0)>30000))sendAndRefresh('rh_list_packs',{passive:true}).catch(showError);
        if(packsSubTab==='shop'&&!shopDecks.length)loadShopDecks().catch(showError);
        if(packsSubTab==='sniper')refreshSniperCatalog().catch(showError);
      }else if(tab==='battlepass'){inventoryIdentityPending=false;render(false);await mountBattlepass();}
    }catch(e){if(tab==='inventory')invMsg={ok:false,msg:e.message};if(tab==='battlepass'&&sequence===ownedViewSequence)bpIdentityError=String(e.message||e);if(localTab===tab&&tab!=='battlepass')showError(e);}
    finally{if(sequence===ownedViewSequence){inventoryIdentityPending=false;if(localTab===tab&&(tab!=='battlepass'||bpIdentityError))render(true,true);}}
  }
  async function peopleSearch() {
    const q = (shadow.querySelector('[data-people-input]')?.value ?? peopleQuery ?? '').trim();
    peopleQuery = q;
    if (!q) { peopleMsg = { ok: false, msg: 'Введите ник' }; render(true); return; }
    peopleBusy = true; peopleMsg = { ok: true, msg: `Ищу «${q}»…` }; peopleSelected = null; render(true);
    const r = await rhApi(`/api/v2/search/?query=${encodeURIComponent(q)}&field=users&count=12&page=1`).catch(() => null);
    peopleBusy = false;
    peopleResults = r?.data?.results || [];
    peopleMsg = peopleResults.length ? null : { ok: false, msg: `Никого не нашлось по «${q}».` };
    render(true);
  }
  function peopleSelect(id) {
    const u = peopleResults.find(x => String(x.id) === String(id));
    if (u) { peopleSelected = u; peopleView = 'search'; peopleMsg = null; render(true); }
  }
  async function peopleFriendRequest() {
    if (!peopleSelected || peopleBusy) return;
    peopleBusy = true; peopleMsg = { ok: true, msg: 'Отправляю заявку…' }; render(true);
    const me = await getMyUserId();
    const r = await rhApi(`/api/v2/users/${me}/friends-requests/`, { method: 'POST', body: { to_user: peopleSelected.id } }).catch(() => null);
    peopleBusy = false;
    peopleMsg = r?.ok ? { ok: true, msg: 'Заявка в друзья отправлена ✅' } : { ok: false, msg: r ? `Не удалось: ${apiErrText(r.data, r.status)}` : 'Сеть недоступна.' };
    render(true);
  }
  // count>50 → 400. Тянем страницами по 50; возвращаем {cards, hasNext}.
  async function loadTradeCards(userId, page = 1) {
    const r = await rhApi(`/api/v2/inventory/items/cards/${userId}/?count=50&ordering=-id&is_favorite=false&is_exchangeable=true&card__is_exchangeable=true&page=${page}`).catch(() => null);
    return { cards: r?.data?.results || [], hasNext: !!(r?.data?.next) };
  }
  async function peopleOpenTrade() {
    if (!peopleSelected) return;
    peopleView = 'trade'; peopleGive = new Set(); peopleWant = new Set(); peopleComment = ''; peopleMsg = null;
    peopleMyCards = []; peopleTheirCards = []; peopleMyPage = 1; peopleTheirPage = 1; peopleMyHasMore = false; peopleTheirHasMore = false;
    peopleCardsBusy = true; render(true);
    const me = await getMyUserId();
    const [mine, theirs] = await Promise.all([loadTradeCards(me, 1), loadTradeCards(peopleSelected.id, 1)]);
    peopleMyCards = mine.cards; peopleMyHasMore = mine.hasNext;
    peopleTheirCards = theirs.cards; peopleTheirHasMore = theirs.hasNext;
    peopleCardsBusy = false; render(true);
  }
  // Догружает ВСЕ оставшиеся страницы для стороны (give=мой инвентарь, want=его).
  async function peopleLoadAll(side) {
    if (peopleLoadingAll) return;
    peopleLoadingAll = true; render(true);
    const userId = side === 'give' ? await getMyUserId() : peopleSelected.id;
    let page = side === 'give' ? peopleMyPage : peopleTheirPage;
    let hasMore = side === 'give' ? peopleMyHasMore : peopleTheirHasMore;
    let guard = 0;
    while (hasMore && guard++ < 60 && !murimStop) {
      page += 1;
      const res = await loadTradeCards(userId, page);
      if (side === 'give') { peopleMyCards = peopleMyCards.concat(res.cards); peopleMyPage = page; peopleMyHasMore = res.hasNext; }
      else { peopleTheirCards = peopleTheirCards.concat(res.cards); peopleTheirPage = page; peopleTheirHasMore = res.hasNext; }
      hasMore = res.hasNext;
      render(true);
      await new Promise(r => setTimeout(r, 140));
    }
    peopleLoadingAll = false; render(true);
  }
  const RANK_ORDER = { rank_g: -1, rank_f: 0, rank_e: 1, rank_d: 2, rank_c: 3, rank_b: 4, rank_a: 5, rank_s: 6, rank_ss: 7, rank_sss: 8, rank_ex: 9 };
  function sortTradeCards(cards) {
    const arr = cards.slice();
    const pw = c => Number(c.final_power ?? c.power ?? c.base_power ?? 0);
    const rk = c => RANK_ORDER[c.card?.rank] ?? -2;
    if (peopleSort === 'power') arr.sort((a, b) => pw(b) - pw(a));
    else if (peopleSort === 'rank') arr.sort((a, b) => (rk(b) - rk(a)) || (pw(b) - pw(a)));
    else if (peopleSort === 'enh') arr.sort((a, b) => (Number(b.enhancement || 0) - Number(a.enhancement || 0)) || (pw(b) - pw(a)));
    return arr; // 'new' → серверный порядок (-id, новые сверху)
  }
  function peopleToggleCard(side, itemId) {
    const set = side === 'give' ? peopleGive : peopleWant;
    if (set.has(itemId)) set.delete(itemId); else set.add(itemId);
    render(true);
  }
  async function peopleSendTrade() {
    if (peopleBusy || !peopleSelected) return;
    if (!peopleGive.size && !peopleWant.size) { peopleMsg = { ok: false, msg: 'Выбери хотя бы одну карту.' }; render(true); return; }
    peopleComment = shadow.querySelector('[data-people-comment]')?.value ?? peopleComment;
    peopleBusy = true; peopleMsg = { ok: true, msg: 'Отправляю обмен…' }; render(true);
    const me = await getMyUserId();
    const r = await rhApi(`/api/v2/inventory/${me}/exchanges/`, { method: 'POST', body: {
      creator: me, partner: peopleSelected.id,
      items_creator: { cards: [...peopleGive] }, items_partner: { cards: [...peopleWant] },
      message_creator: peopleComment || ''
    } }).catch(() => null);
    peopleBusy = false;
    const okId = r?.data?.id || r?.data?.content?.id;
    if (r?.ok || okId) { peopleMsg = { ok: true, msg: 'Обмен отправлен ✅' }; peopleView = 'search'; }
    else peopleMsg = { ok: false, msg: r ? `Не удалось отправить обмен: ${apiErrText(r.data, r.status)}` : 'Сеть недоступна — обмен не отправлен.' };
    render(true);
  }

  // ===== Вкладка «Визуал» → подвкладка «Гильдия» =====
  function fmtK(n) {
    n = Number(n || 0);
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  }
  function guildDescText(html) {
    return String(html || '')
      .replace(/<\/p>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ')
      .replace(/\n{3,}/g, '\n\n').trim();
  }
  async function fetchGuildData(dir) {
    const encodedDir = encodeURIComponent(dir);
    const clubRequest = apiFetch(location.origin + '/api/v2/clubs/' + encodedDir + '/', { credentials: 'include' }).then(r => r.json());
    const membersRequest = apiFetch(location.origin + '/api/v2/clubs/' + encodedDir + '/members/?count=50&page=1', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null).catch(() => null);
    const [clubRaw, memRaw] = await Promise.all([clubRequest, membersRequest]);
    const c = clubRaw?.content || clubRaw;
    if (!c || !c.id) throw new Error('Гильдия не найдена');
    let members = memRaw?.content?.results || memRaw?.results || memRaw?.content || (Array.isArray(memRaw) ? memRaw : []);
    members = (Array.isArray(members) ? members : []).slice().sort((a, b) => (b.coins_spent || 0) - (a.coins_spent || 0));
    return { c, members, myId: 0 };
  }
  // Вкладка «Визуал» — ТОЛЬКО настройки показа. Сама карточка рендерится поверх страницы гильдии.
  function visualTab() {
    const s = state.settings || {};
    const sub = visualSubTab === 'online' ? 'online' : 'guild';
    const tabs = `
      <div class="sub-tabs">
        <button class="sub-tab ${sub === 'guild' ? 'active' : ''}" data-visual-sub="guild">🏰 Гильдия</button>
        <button class="sub-tab ${sub === 'online' ? 'active' : ''}" data-visual-sub="online">👤 Пользователь</button>
      </div>`;
    if (sub === 'online') {
      const onlineOn = s.profileOnlineOnPage !== false;
      const insightsOn = s.profileInsightsOnPage !== false;
      const onProfile = /^\/user\/\d+/i.test(location.pathname);
      const status = onProfile
        ? (onlineOn ? '✅ Ты на профиле — под полосой уровня показана чёрная рамка с датой/временем последнего входа.' : 'Ты на профиле, но показ выключен — включи тумблер выше.')
        : 'Открой любой профиль пользователя (например, из топа вкладчиков гильдии) — под полосой уровня появится рамка «был в сети».';
      return `${tabs}
      <section class="panel-card accent visual-online-panel">
        <div class="section-head"><div><span class="visual-kicker">ПОЛЬЗОВАТЕЛЬ · ПУБЛИЧНЫЕ ДАННЫЕ</span><h3>Профиль, статус и краткая сводка</h3><p>Настройки для страницы пользователя: «в сети» или время последнего визита, а ниже — публичная статистика, которую сайт не показывает в шапке профиля.</p></div></div>
        <label class="check"><input type="checkbox" data-setting="profileOnlineOnPage" ${onlineOn ? 'checked' : ''}> Показывать статус «был в сети»</label>
        <label class="check" style="margin-top:9px"><input type="checkbox" data-setting="profileInsightsOnPage" ${insightsOn ? 'checked' : ''}> Добавлять публичную статистику: регистрация и подписчики</label>
        <div class="promo-result info" style="margin-top:12px">${status}</div>
      </section>`;
    }
    const on = s.guildOnPage !== false;
    const onGuild = /\/guild\/[^/?#]+/i.test(location.pathname);
    const status = onGuild
      ? (on ? '✅ Новое оформление — основной вид гильдии. Родной вид доступен при выключении этой настройки.' : 'Ты на странице гильдии, но показ выключен — включи тумблер выше.')
      : 'Открой любую гильдию (например, свою) — её страница заменится компактной карточкой.';
    return `${tabs}
      <section class="panel-card accent visual-guild-panel">
        <div class="section-head"><div><span class="visual-kicker">ГИЛЬДИЯ · ОБЗОР</span><h3>Улучшенная страница гильдии</h3><p>Основное оформление обзора и обсуждений гильдии. Отключи настройку ниже, чтобы вернуться к родному виду.</p></div></div>
        <label class="check"><input type="checkbox" data-setting="guildOnPage" ${on ? 'checked' : ''}> Заменять страницу гильдии карточкой</label>
        <label class="check" style="margin-top:9px"><input type="checkbox" data-setting="guildShowDescription" ${s.guildShowDescription !== false ? 'checked' : ''}> Показывать описание гильдии</label>
        <label class="check" style="margin-top:9px"><input type="checkbox" data-setting="guildTop10Only" ${s.guildTop10Only ? 'checked' : ''}> В компактном виде показывать только топ-10</label>
        <label class="check" style="margin-top:9px"><input type="checkbox" data-setting="guildBonusesCollapsed" ${s.guildBonusesCollapsed ? 'checked' : ''}> Сворачивать дополнительные бонусы</label>
        <label class="check" style="margin-top:9px"><input type="checkbox" data-setting="guildShowPosts" ${s.guildShowPosts !== false ? 'checked' : ''}> Показывать вкладку обсуждений</label>
        <div class="promo-result info" style="margin-top:12px">${status}</div>
      </section>`;
  }
  // Панель действий гильдии, ВСТРОЕННАЯ В КАРТОЧКУ (не отдельный топбар сверху): «Взнос»+быстрый взнос
  // сгруппированы в один контрол (зона взноса), рядом чат; членство — справа. Data-атрибуты те же —
  // привязки в injectGuildHost ловят их по всему shadow, где бы кнопки ни находились.
  function guildActionsHtml(c) {
    const memBtn = c.is_member
      ? `<button class="smgv-btn danger" data-guild-act="leave">Покинуть</button>`
      : c.is_waiting
        ? `<button class="smgv-btn" data-guild-act="cancel">Отменить заявку</button>`
        : `<button class="smgv-btn primary" data-guild-act="join">${c.is_public ? 'Вступить' : 'Подать заявку'}</button>`;
    const q = guildQuickAmount();
    const contribute = !c.is_member ? ''
      : q
        ? `<div class="g-act-group"><button class="smgv-btn smgv-donate" data-guild-donate title="Внести молнии в гильдию">💰 Взнос</button><button class="smgv-btn smgv-quick" data-guild-quick title="Быстрый взнос ⚡${q} — один клик, без окна">⚡ ${q}</button></div>`
        : `<button class="smgv-btn smgv-donate" data-guild-donate title="Внести молнии в гильдию">💰 Взнос</button>`;
    return `<div class="g-actions">
      <div class="g-actions-main">
        ${contribute}
        <a class="smgv-btn smgv-chat" href="${escapeHtml(location.origin + '/chat')}" title="Чат гильдии">💬 Чат</a>
      </div>
      <div class="g-actions-side">${memBtn}</div>
    </div>`;
  }
  function buildGuildCardInner(c, members, myId = 0) {
    const li = c.level_info || {};
    const lb = li.bonuses || {};
    const reg = c.regression?.bonuses || {};
    const perks = Array.isArray(c.perks) ? c.perks : [];
    const wall = vpMedia(c.wallpaper?.high || c.wallpaper?.mid || '');
    const av = vpMedia(c.avatar?.high || c.avatar?.mid || '');
    const membersMax = Number(c.max_members_count || li.max_members_count || 0);
    const full = membersMax > 0 && Number(c.members_count) >= membersMax;
    const expBar = Number(li.max_exp) > 0 ? Math.min(100, Math.round(Number(c.exp) / Number(li.max_exp) * 100)) : null;

    // Перки приходят по одному объекту НА КАЖДЫЙ уровень → группируем по имени: макс.уровень + сумма эффектов.
    const FLAT = ['coins_boost', 'drop_card_chance', 'additional_members_count', 'packs_per_week', 'upgrade_points'];
    const groups = {};
    for (const pk of perks) {
      const key = pk.name || String(pk.bonuses?.id || pk.id);
      const g = groups[key] || (groups[key] = { name: pk.name || '', description: pk.description || '', level: 0, cost: 0, regression: 0, sum: { deck: false, ranks: false } });
      const pkLevel = Number(pk.level || 0);
      if (pkLevel >= g.level) {
        g.level = pkLevel;
        g.cost = Number(pk.cost_points || 0);
        g.regression = Number(pk.required_regression || 0);
      }
      const b = pk.bonuses || {};
      for (const f of FLAT) g.sum[f] = (g.sum[f] || 0) + Number(b[f] || 0);
      g.sum.deck = g.sum.deck || !!b.can_create_deck;
      g.sum.ranks = g.sum.ranks || !!b.can_create_ranks;
    }
    const perkList = Object.values(groups);
    // Итоговые бонусы гильдии = множители уровня + (регрессия + сумма перков) по плоским полям.
    const tot = f => Number(reg[f] || 0) + perkList.reduce((s, g) => s + Number(g.sum[f] || 0), 0);
    const chip = (icon, text, tone) => `<span class="g-chip gt-${tone}"><i>${icon}</i>${text}</span>`;
    // Разделяем: множители уровня (×N) отдельно от плоских прибавок регрессии+перков (+N).
    const mulChips = [
      lb.coins_chance_multiplier ? chip('💰', `монеты ×${lb.coins_chance_multiplier}`, 'coins') : '',
      lb.card_chance_multiplier ? chip('🃏', `карты ×${lb.card_chance_multiplier}`, 'cards') : '',
      lb.give_deck_once_week ? chip('📦', 'колода/нед', 'packs') : ''
    ].filter(Boolean);
    const infraChips = [
      tot('additional_members_count') ? chip('👥', `+${tot('additional_members_count')} мест`, 'members') : '',
      tot('upgrade_points') ? chip('⭐', `+${tot('upgrade_points')} очк.`, 'points') : ''
    ].filter(Boolean);

    const perkIcon = s => s.coins_boost ? '💰' : s.drop_card_chance ? '🃏' : s.additional_members_count ? '👥' : s.packs_per_week ? '📦' : s.upgrade_points ? '⭐' : s.deck ? '🎴' : s.ranks ? '🏷️' : '✨';
    const perkTone = s => s.coins_boost ? 'coins' : s.drop_card_chance ? 'cards' : s.additional_members_count ? 'members' : s.packs_per_week ? 'packs' : s.upgrade_points ? 'points' : 'mul';
    const perkEffect = s => [
      s.coins_boost ? `+${s.coins_boost}% монет` : '', s.drop_card_chance ? `+${s.drop_card_chance}% карт` : '',
      s.additional_members_count ? `+${s.additional_members_count} мест` : '', s.packs_per_week ? `+${s.packs_per_week} пак/нед` : '',
      s.upgrade_points ? `+${s.upgrade_points} очк.` : '', s.deck ? 'колоды' : '', s.ranks ? 'ранги' : ''
    ].filter(Boolean).join(', ');
    const perkChips = perkList.map(g =>
      `<button type="button" class="g-perk gt-${perkTone(g.sum)}" data-perk-expand title="Показать детали перка"><span class="g-perk-ic">${perkIcon(g.sum)}</span><div class="g-perk-tx"><b>${escapeHtml(g.name)}</b><small>${escapeHtml(perkEffect(g.sum) || g.description || '')}</small><p class="g-perk-detail">${escapeHtml(g.description || 'Описание отсутствует')}${g.cost ? `<br><em>Стоимость текущего уровня: ${g.cost} очк.${g.regression ? ` · нужна регрессия ${g.regression}` : ''}</em>` : ''}</p></div>${g.level ? `<span class="g-lvl">ур.${g.level}</span>` : ''}<span class="g-perk-more">⌄</span></button>`
    ).join('');

    const roleTag = r => r === 'creator' ? '<span class="g-role-tag creator">Создатель</span>' : r === 'admin' ? '<span class="g-role-tag admin">Админ</span>' : '';
    const creatorId = Number(c.created_by?.id || c.created_by || 0);
    // Current API sends membership permissions instead of the former role field.
    const contributionList = (Array.isArray(members) ? members : []).map(m => ({
      ...m, role:(creatorId && Number(m.user?.id) === creatorId) || m.can_destroy === true ? 'creator'
        : m.role || ((m.can_manage_permissions === true || m.can_kick_member === true) ? 'admin' : '')
    })).sort((a, b) => Number(b.coins_spent || 0) - Number(a.coins_spent || 0));
    const list = gpMemberSort === 'roles'
      ? contributionList.slice().sort((a, b) => (Number(b.role === 'creator') * 2 + Number(b.role === 'admin')) - (Number(a.role === 'creator') * 2 + Number(a.role === 'admin')) || Number(b.coins_spent || 0) - Number(a.coins_spent || 0))
      : contributionList;
    const maxCoins = contributionList.reduce((mx, m) => Math.max(mx, Number(m.coins_spent || 0)), 0) || 1;
    const myIndex = myId ? contributionList.findIndex(m => Number(m.user?.id || 0) === Number(myId)) : -1;
    const myMember = myIndex >= 0 ? contributionList[myIndex] : null;
    const medal = ['🥇', '🥈', '🥉'];
    const compactLimit = state?.settings?.guildTop10Only ? 10 : list.length;
    const shown = gpMembersExpanded ? list.length : Math.min(compactLimit, list.length);
    const topRows = list.slice(0, shown).map((m, i) => {
      const u = m.user || {};
      const pct = Math.max(4, Math.round(Number(m.coins_spent || 0) / maxCoins * 100));
      const rank = i < 3 ? `<span class="g-rank g-medal">${medal[i]}</span>` : `<span class="g-rank">${i + 1}</span>`;
      const href = u.id ? ` href="${escapeHtml(location.origin + '/user/' + u.id + '/about')}"` : '';
      return `<a class="g-member"${href} style="--pct:${pct}%">
        ${rank}
        <span class="g-ava">${vpAvatar(u.avatar, 30, true)}${vpAvatarFrame(u.frame)}${m.role === 'creator' ? '<span class="g-crown">👑</span>' : ''}</span>
        <div class="g-member-tx"><b><span class="g-mname">${escapeHtml(u.username || '—')}</span>${roleTag(m.role)}</b><small>${escapeHtml(m.rank?.rank_name || u.tagline || '')}</small></div>
        <span class="g-coins">${fmtK(m.coins_spent)}<i>💰</i></span>
      </a>`;
    }).join('');
    const membersMore = list.length > compactLimit
      ? `<div class="g-members-more"><button class="smgv-btn" data-members-expand>${gpMembersExpanded ? '▲ Свернуть' : `▼ Раскрыть всех (${list.length})`}</button></div>`
      : '';

    const desc = guildDescText(c.description);
    const greeting = guildDescText(c.greeting_message);
    const headChips = [
      Number(c.rank) > 0 ? `#${c.rank} в рейтинге` : '',
      c.is_public ? 'Открытый набор' : 'Вступление по заявке'
    ].filter(Boolean);
    const mainBonuses = [
      { tone: 'coins', icon: '⚡', title: 'Молнии', value: `${lb.coins_chance_multiplier ? `×${lb.coins_chance_multiplier}` : '×1'}${tot('coins_boost') ? ` · +${tot('coins_boost')}%` : ''}` },
      { tone: 'cards', icon: '🃏', title: 'Карты', value: `${lb.card_chance_multiplier ? `×${lb.card_chance_multiplier}` : '×1'}${tot('drop_card_chance') ? ` · +${tot('drop_card_chance')}%` : ''}` },
      { tone: 'packs', icon: '📦', title: 'Колоды', value: `${lb.give_deck_once_week ? '1/нед' : '—'}${tot('packs_per_week') ? ` · +${tot('packs_per_week')}/нед` : ''}` }
    ].filter(x => x.value !== '×1' && x.value !== '—');
    const myContribution = myMember ? `<div class="g-my-contribution"><span>Твой вклад</span><b>${fmtK(myMember.coins_spent)} 💰</b><small>#${myIndex + 1} по вкладу</small></div>` : '';
    return `
      <section class="guild-card">
        <div class="g-banner"${wall ? ` style="background-image:url('${escapeHtml(wall)}')"` : ''}>
          <div class="g-banner-grad"></div>
          <div class="g-head">
            ${av ? `<img class="g-avatar" src="${escapeHtml(av)}" alt="" onerror="this.style.visibility='hidden'">` : ''}
            <div class="g-title">
              <div class="g-eyebrow"><span class="g-live-dot"></span>${c.is_member ? 'Твоя гильдия' : 'Гильдия ReManga'}</div>
              <div class="g-name">${escapeHtml(c.name || c.dir)}</div>
              <div class="g-sub">Ур. ${c.cur_level}${li.name ? ` «${escapeHtml(li.name)}»` : ''}</div>
              <div class="g-head-chips">${headChips.map(t => `<span>${escapeHtml(t)}</span>`).join('')}</div>
            </div>
          </div>
        </div>
        ${expBar != null ? `<div class="g-exp" role="progressbar" aria-label="Опыт гильдии" aria-valuenow="${expBar}" aria-valuemin="0" aria-valuemax="100" title="${fmtK(c.exp)} / ${fmtK(li.max_exp)} опыта"><i style="width:${expBar}%"></i></div>` : ''}
        ${guildActionsHtml(c)}
        <div class="g-stats">
          <div class="g-stat ${full ? 'g-stat-full' : ''}"><span>Участники</span><b>${c.members_count}${membersMax ? '/' + membersMax : ''}</b><small>${full ? 'мест нет' : `свободно ${Math.max(0, membersMax - Number(c.members_count || 0))}`}</small></div>
          <div class="g-stat"><span>Монет влито</span><b>${fmtK(c.total_coins_spent)}</b><small>всего</small></div>
          <div class="g-stat"><span>Опыт</span><b>${fmtK(c.exp)}</b><small>${escapeHtml(li.name || '')}</small></div>
          <div class="g-stat"><span>Доступ</span><b>${c.is_public ? 'Открытая' : 'Закрытая'}</b><small>${c.is_member ? 'ты в ней' : c.is_waiting ? 'заявка' : ''}</small></div>
        </div>
        <div class="g-body"><div class="g-overview">
        ${greeting ? `<details class="g-greeting"><summary>Сообщение гильдии <span>⌄</span></summary><p>${escapeHtml(greeting)}</p></details>` : ''}
        ${mainBonuses.length ? `<div class="g-sec">Бонусы гильдии</div><div class="g-main-bonuses">${mainBonuses.map(x => `<div class="g-main-bonus gt-${x.tone}"><i>${x.icon}</i><span>${x.title}</span><b>${x.value}</b></div>`).join('')}</div>` : ''}
        ${infraChips.length ? `<details class="g-bonus-more" ${state?.settings?.guildBonusesCollapsed ? '' : 'open'}><summary>Дополнительные бонусы <span>⌄</span></summary><div class="g-chips">${infraChips.join('')}</div></details>` : ''}
        ${perkList.length ? `<div class="g-sec">Перки (${perkList.length})</div><div class="g-perks">${perkChips}</div>` : ''}
        ${state?.settings?.guildShowDescription !== false && desc ? `<details class="g-description"><summary>О гильдии <span>⌄</span></summary><div class="g-desc">${escapeHtml(desc)}</div></details>` : ''}
        </div><aside class="g-roster" aria-label="Участники гильдии">
        ${myContribution}
        ${list.length ? `<div class="g-members-head"><div class="g-sec">Участники <span>${c.members_count || list.length}</span></div><div class="g-member-sort"><button class="${gpMemberSort === 'coins' ? 'active' : ''}" data-members-sort="coins">По вкладу</button><button class="${gpMemberSort === 'roles' ? 'active' : ''}" data-members-sort="roles">Роли</button></div></div><div class="g-members-scroll" data-guild-scroll="members" tabindex="0" role="region" aria-label="Список участников"><div class="g-members">${topRows}</div>${membersMore}</div>` : '<div class="smgv-note">Список участников недоступен.</div>'}
        </aside></div>
      </section>`;
  }

  // ===== Обсуждения гильдии (посты) =====
  // У постов нет REST-эндпоинта — они приходят SSR-рендером в HTML /guild/{dir}/posts (React Query
  // dehydrated state, формат tRPC/superjson `pages[].results[]`). Тянем эту HTML и парсим стейт.
  async function fetchGuildPosts(dir) {
    const response = await ReMangaRuntime.boundedFetch(location.origin + '/guild/' + encodeURIComponent(dir) + '/posts', { credentials: 'include' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const html = await response.text();
    const idx = html.indexOf('"pages":[{');
    if (idx < 0) return [];
    const start = html.indexOf('[', idx + 7);
    let depth = 0, i = start, inStr = false, esc = false;
    for (; i < html.length; i += 1) {
      const ch = html[i];
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === '[') depth += 1;
      else if (ch === ']') { depth -= 1; if (depth === 0) { i += 1; break; } }
    }
    let pages;
    try { pages = JSON.parse(html.slice(start, i)); } catch (_e) { return []; }
    const out = [];
    for (const pg of (pages || [])) for (const r of (pg?.results || [])) if (!r.is_deleted && !r.is_banned) out.push(r);
    return out;
  }
  function relTime(iso) {
    const t = Date.parse(iso);
    if (!t) return '';
    const s = Math.max(0, (Date.now() - t) / 1000);
    const units = [['г', 31536000], ['мес', 2592000], ['нед', 604800], ['дн', 86400], ['ч', 3600], ['мин', 60]];
    for (const [u, sec] of units) { const n = Math.floor(s / sec); if (n >= 1) return `${n} ${u} назад`; }
    return 'только что';
  }
  // Картинка-вложение поста/коммента. У поста поле `attachment{high,mid}` (путь /media/posts/…/attachment_*.webp).
  // Раньше вьювер её игнорировал (только стрипнутый текст) — теперь рисуем <img>, клик открывает полный размер.
  function guildAttachImg(obj, cls) {
    const a = obj && obj.attachment;
    const url = a && (a.high || a.mid || a.low);
    if (!url) return '';
    const full = vpMedia(a.high || a.mid || url);
    const disp = vpMedia(a.mid || a.high || url);
    return `<div class="${cls}"><a href="${escapeHtml(full)}" target="_blank" rel="noopener"><img src="${escapeHtml(disp)}" loading="lazy" alt="вложение" onerror="this.closest('.${cls}').style.display='none'"></a></div>`;
  }
  function buildGuildPostsInner(dir, posts, loading) {
    if (loading) return `<section class="g-discussion-state" aria-live="polite"><span class="g-discussion-symbol">💬</span><h2>Обсуждения</h2><p>Загружаю темы…</p></section>`;
    if (gpPostsError) return `<section class="g-discussion-state"><h2>Не удалось загрузить обсуждения</h2><p>${escapeHtml(gpPostsError)}</p><button class="smgv-btn" data-posts-retry>Повторить</button></section>`;
    if (!posts || !posts.length) return `<section class="g-discussion-state"><span class="g-discussion-symbol">💬</span><h2>Здесь пока тихо</h2><p>В гильдии ещё нет обсуждений.</p></section>`;
    const sorted = posts.slice().sort((a, b) => (Number(!!b.is_pinned) - Number(!!a.is_pinned)) || (Date.parse(b.created_at) - Date.parse(a.created_at)));
    const rows = sorted.map(post => {
      const au = post.author_user || {};
      const name = au.username || post.author_club?.name || '—';
      const avatar = au.avatar || post.author_club?.avatar;
      const body = postPlainText(post.text);
      const title = postPlainText(post.header || '').trim() || body.split('\n')[0]?.slice(0,100) || 'Без названия';
      const selected = String(gpOpenPost?.id || '') === String(post.id);
      return `<button type="button" class="g-thread ${selected ? 'selected' : ''}" data-post-open="${escapeHtml(String(post.id))}" aria-pressed="${selected}">
        <span class="g-thread-top"><span class="g-ava">${vpAvatar(avatar, 26)}</span><span class="g-thread-author">${escapeHtml(name)}</span>${post.is_pinned ? '<span class="g-thread-pin" title="Закреплено">📌</span>' : ''}</span>
        <span class="g-thread-title">${escapeHtml(title)}</span>
        ${body ? `<span class="g-thread-preview">${escapeHtml(body)}</span>` : ''}
        <span class="g-thread-meta"><time>${relTime(post.created_at)}</time><span>♡ ${Number(post.score || 0)}</span><span>💬 ${Number(post.count_comments || 0)}</span></span>
      </button>`;
    }).join('');
    const reader = gpOpenPost ? buildGuildPostDetail(dir, gpOpenPost, gpComments, gpCommentsLoading)
      : '<div class="g-discussion-state"><span class="g-discussion-symbol">💬</span><h2>Выбери обсуждение</h2><p>Текст и комментарии откроются здесь.</p></div>';
    return `<section class="g-discussions ${gpOpenPost ? 'has-selection' : ''}">
      <aside class="g-thread-nav" aria-label="Темы гильдии"><div class="g-discussion-heading"><h2>Обсуждения</h2><span>${posts.length}</span></div>
        <div class="g-thread-scroll" data-guild-scroll="threads" tabindex="0">${rows}</div></aside>
      <div class="g-thread-reader"><div class="g-reader-scroll" data-guild-scroll="post:${escapeHtml(String(gpOpenPost?.id || 'none'))}" tabindex="0" role="region" aria-label="Обсуждение и комментарии">${reader}</div></div>
    </section>`;
  }
  function reinjectGuild() { if (gpCache && guildAboutDir() === gpCacheDir) injectGuildHost(gpCacheDir, gpCache); }
  function switchGuildTab(dir, tab) {
    if (tab === gpTab && !gpOpenPost) return;
    gpTab = tab; gpOpenPost = null; gpComments = null;   // выход из детали поста
    if (tab === 'posts' && gpPostsDir !== dir) loadGuildPosts(dir);
    else reinjectGuild();
  }
  function loadGuildPosts(dir) {
    if (gpPostsRequest?.dir === dir) { reinjectGuild(); return; }
    const request = gpPostsRequest = {dir};
    gpPostsLoading = true; gpPostsError = ''; reinjectGuild();
    fetchGuildPosts(dir).then(posts => {
      if (gpPostsRequest !== request || gpCacheDir !== dir) return;
      gpPosts = posts; gpPostsDir = dir;
    }).catch(error => {
      if (gpPostsRequest !== request) return;
      gpPostsError = `Сайт не вернул темы. ${String(error?.message || '')}`;
    }).finally(() => {
      if (gpPostsRequest !== request) return;
      gpPostsLoading = false; gpPostsRequest = null;
      if (gpTab === 'posts' && guildAboutDir() === dir) reinjectGuild();
    });
  }
  // ===== Пост детально + комментарии (по «Обсудить») =====
  function decodeHtml(s) {
    return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  }
  // Пост (SSR) — настоящие теги; коммент (REST) — двойное экранирование (&lt;p&gt;…&amp;lt;3). Порядок:
  // сначала раскрыть экранированные ТЕГИ, потом br/p→\n и срез тегов, ПОТОМ раскодировать сущности в
  // тексте (напр. &lt;3 → <3) — иначе «<3» ломает срез тегов.
  function postPlainText(html) {
    let t = String(html || '');
    let guard = 0;
    while (/&lt;\s*(?:p|br|span|div|a|b|i|strong|em|\/)/i.test(t) && guard++ < 3) t = decodeHtml(t);
    t = t.replace(/<\/p>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
    t = decodeHtml(t);
    return t.replace(/\{[^{}]*(?:entity-block|"entity")[^{}]*\}/g, '').replace(/\n{3,}/g, '\n\n').trim();
  }
  async function fetchGuildComments(postId) {
    const r = await apiFetch(location.origin + '/api/v2/activity/comments/?page=1&post_id=' + encodeURIComponent(postId), { credentials: 'include' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json().catch(() => null);
    const c = j?.content || j;
    return Array.isArray(c?.results) ? c.results : (Array.isArray(c) ? c : []);
  }
  function openGuildPost(dir, postId) {
    const post = (gpPosts || []).find(p => String(p.id) === String(postId));
    if (!post) return;
    if (String(gpOpenPost?.id || '') === String(postId) && gpCommentsLoading) return;
    gpOpenPost = post; gpComments = null; gpCommentsError = ''; gpCommentsLoading = true; reinjectGuild();
    const current = () => gpCacheDir === dir && String(gpOpenPost?.id || '') === String(postId);
    fetchGuildComments(postId)
      .then(cs => { if (current()) gpComments = cs; })
      .catch(error => { if (current()) gpCommentsError = `Не удалось загрузить комментарии. ${String(error?.message || '')}`; })
      .finally(() => { if (current()) { gpCommentsLoading = false; reinjectGuild(); } });
  }
  function closeGuildPost() { gpOpenPost = null; gpComments = null; reinjectGuild(); }
  // Кнопки лайк/дизлайк (голос). rated: 0=лайк, 1=дизлайк, иначе нет. Для поста data-pvote, для коммента data-cvote.
  function guildVoteBtns(kind, id, rated, score) {
    const a = kind === 'post' ? 'data-pvote' : 'data-cvote';
    const sa = kind === 'post' ? 'data-pscore' : 'data-cscore';
    return `<span class="g-vote">
      <button class="g-vbtn like${rated === 0 ? ' on' : ''}" ${a}="${escapeHtml(String(id))}" data-vtype="0">👍 <span class="g-vc" ${sa}="${escapeHtml(String(id))}">${Number(score || 0)}</span></button>
      <button class="g-vbtn dislike${rated === 1 ? ' on' : ''}" ${a}="${escapeHtml(String(id))}" data-vtype="1">👎</button>
    </span>`;
  }
  // Единый рендер строки коммента/ответа: голоса + «Ответить» + (для верхних) «Посмотреть N ответов» и контейнер ветки.
  function guildCommentRowHtml(com, opts) {
    opts = opts || {};
    const isReply = !!opts.isReply;
    const rootId = opts.rootId != null ? opts.rootId : com.id; // корень ветки → reply_to
    const cu = com.user || {};
    const cn = cu.username || '—';
    const role = com.left_by?.name;
    const badge = role && role !== 'Пользователь' ? `<span class="g-cbadge">${escapeHtml(role)}</span>` : '';
    const ctext = postPlainText(com.text);
    const nReplies = Number(com.count_replies || 0);
    return `<div class="g-comment${isReply ? ' g-reply' : ''}${com.is_pinned ? ' pinned' : ''}" data-cid="${escapeHtml(String(com.id))}">
      <span class="g-ava">${vpAvatar(cu.avatar, isReply ? 26 : 30)}</span>
      <div class="g-comment-b">
        <div class="g-comment-h"><b>${escapeHtml(cn)}</b>${badge}${cu.is_premium ? '<span class="g-prem">PREM</span>' : ''}${com.is_pinned ? '<span class="g-cpin">📌</span>' : ''}</div>
        ${ctext ? `<div class="g-comment-tx">${escapeHtml(ctext)}</div>` : ''}
        ${guildAttachImg(com, 'g-comment-img')}
        <div class="g-comment-f">
          ${guildVoteBtns('comment', com.id, com.rated, com.score)}
          <button class="g-linkbtn" data-reply-to="${escapeHtml(String(rootId))}" data-reply-name="${escapeHtml(cn)}">Ответить</button>
          ${(!isReply && nReplies) ? `<button class="g-linkbtn" data-replies="${escapeHtml(String(com.id))}">Посмотреть ${nReplies} ${ruPlural(nReplies, ['ответ', 'ответа', 'ответов'])}</button>` : ''}
        </div>
        ${isReply ? '' : `<div class="g-replies" data-replies-box="${escapeHtml(String(com.id))}"></div>`}
      </div>
    </div>`;
  }
  function buildGuildPostDetail(dir, post, comments, loading) {
    const au = post.author_user || {};
    const name = au.username || post.author_club?.name || '—';
    const avatar = au.avatar || post.author_club?.avatar;
    const body = postPlainText(post.text);
    const head = post.header && post.header.trim() && post.header.trim() !== name ? `<div class="g-post-h">${escapeHtml(post.header)}</div>` : '';
    const commentsBlock = loading ? `<div class="smgv-note" aria-live="polite">Загружаю комментарии…</div>`
      : gpCommentsError ? `<div class="smgv-note">${escapeHtml(gpCommentsError)} <button class="smgv-btn" data-comments-retry>Повторить</button></div>` : renderCommentsArea(comments);
    return `<section class="guild-card">
      <div class="g-post-back"><button class="smgv-btn" data-post-back>← К списку тем</button><span class="g-reader-label">Обсуждение</span></div>
      <div class="g-post g-post-detail">
        <div class="g-post-head">
          <span class="g-ava">${vpAvatar(avatar, 40)}</span>
          <div class="g-post-meta"><b>${escapeHtml(name)}${au.is_premium ? ' <span class="g-prem">PREM</span>' : ''}</b><small>${relTime(post.created_at)}${post.is_pinned ? ' · 📌' : ''}</small></div>
        </div>
        ${head}
        ${body ? `<div class="g-post-text">${escapeHtml(body)}</div>` : ''}
        ${guildAttachImg(post, 'g-post-img')}
        <div class="g-post-foot">${guildVoteBtns('post', post.id, post.rated, post.score)}<span class="g-post-stat" data-post-comments>💬 ${Number(post.count_comments || 0)}</span></div>
      </div>
      <div class="g-newcomment">
        <textarea class="g-cinput" data-comment-input data-guild-draft="post:${escapeHtml(String(post.id))}" placeholder="Оставить комментарий…" rows="2"></textarea>
        <div class="g-cbox-actions"><button class="g-send" data-comment-send>Отправить</button><span class="g-cbox-hint">Ctrl+Enter · мин. 4 символа</span></div>
      </div>
      <div data-comments-area>${commentsBlock}</div>
    </section>`;
  }
  // Локальный рендер только области комментов (g-sec + список) — точечно обновляем при новом комменте, не трогая пост.
  function renderCommentsArea(comments) {
    if (!comments || !comments.length) return `<div class="smgv-note">Комментариев пока нет — будьте первым.</div>`;
    const rows = comments.map(com => guildCommentRowHtml(com, {})).join('');
    return `<div class="g-sec" data-comments-count>Комментарии (${comments.length})</div><div class="g-comments">${rows}</div>`;
  }
  function guildShadow() { return document.getElementById('rh-guild-host')?.shadowRoot || null; }
  async function guildApi(path, method, body) {
    const r = await apiFetch(location.origin + path, {
      method, credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let j = null; try { j = await r.json(); } catch (_e) { /* пустое тело */ }
    return { ok: r.ok, status: r.status, body: j };
  }
  async function fetchGuildReplies(commentId) {
    const r = await apiFetch(location.origin + '/api/v2/activity/comments/?page=1&reply_to=' + encodeURIComponent(commentId), { credentials: 'include' });
    const j = await r.json().catch(() => null);
    const c = j?.content || j;
    return Array.isArray(c?.results) ? c.results : (Array.isArray(c) ? c : []);
  }
  // Голос: score хранится как «нетто» (лайк +1, дизлайк −1). Дельта при смене состояния.
  function voteScoreDelta(oldRated, newRated) {
    const val = (x) => (x === 0 ? 1 : x === 1 ? -1 : 0);
    return val(newRated) - val(oldRated);
  }
  async function guildVotePost(postId, type, btn) {
    if (btn._busy) return;
    const grp = btn.closest('.g-vote'); if (!grp) return;
    const likeBtn = grp.querySelector('.g-vbtn.like');
    const disBtn = grp.querySelector('.g-vbtn.dislike');
    const scoreEl = grp.querySelector('[data-pscore]');
    const oldRated = likeBtn.classList.contains('on') ? 0 : disBtn.classList.contains('on') ? 1 : null;
    btn._busy = true; likeBtn.disabled = disBtn.disabled = true;
    try {
      const res = await guildApi('/api/activity/vote-post/', 'POST', { post: Number(postId), type });
      if (!res.ok) throw new Error(res.status);
      const newRated = (res.body && res.body.results && 'rated' in res.body.results) ? res.body.results.rated : (oldRated === type ? null : type);
      likeBtn.classList.toggle('on', newRated === 0);
      disBtn.classList.toggle('on', newRated === 1);
      if (scoreEl) scoreEl.textContent = String((Number(scoreEl.textContent) || 0) + voteScoreDelta(oldRated, newRated));
      if (gpOpenPost && String(gpOpenPost.id) === String(postId)) { gpOpenPost.rated = newRated; gpOpenPost.score = scoreEl ? Number(scoreEl.textContent) : gpOpenPost.score; }
    } catch (_e) { guildToast('Не удалось проголосовать', false); }
    finally { btn._busy = false; likeBtn.disabled = disBtn.disabled = false; }
  }
  async function guildVoteComment(commentId, type, btn) {
    if (btn._busy) return;
    const grp = btn.closest('.g-vote'); if (!grp) return;
    const likeBtn = grp.querySelector('.g-vbtn.like');
    const disBtn = grp.querySelector('.g-vbtn.dislike');
    const scoreEl = grp.querySelector('[data-cscore]');
    const oldRated = likeBtn.classList.contains('on') ? 0 : disBtn.classList.contains('on') ? 1 : null;
    btn._busy = true; likeBtn.disabled = disBtn.disabled = true;
    try {
      const res = await guildApi('/api/activity/votes/', 'POST', { comment: Number(commentId), type });
      if (!res.ok) throw new Error(res.status);
      const c = (res.body && res.body.content) || {};
      const newRated = 'rated' in c ? c.rated : (oldRated === type ? null : type);
      likeBtn.classList.toggle('on', newRated === 0);
      disBtn.classList.toggle('on', newRated === 1);
      if (scoreEl) scoreEl.textContent = String(typeof c.score === 'number' ? c.score : (Number(scoreEl.textContent) || 0) + voteScoreDelta(oldRated, newRated));
      const com = (gpComments || []).find(x => String(x.id) === String(commentId));
      if (com) { com.rated = newRated; if (typeof c.score === 'number') com.score = c.score; }
    } catch (_e) { guildToast('Не удалось проголосовать', false); }
    finally { btn._busy = false; likeBtn.disabled = disBtn.disabled = false; }
  }
  async function guildToggleReplies(commentId, btn) {
    const sh = guildShadow(); if (!sh) return;
    const box = sh.querySelector(`[data-replies-box="${commentId}"]`); if (!box) return;
    if (box.classList.contains('open')) { box.classList.remove('open'); btn.textContent = btn.dataset.viewLabel || 'Посмотреть ответы'; return; }
    if (!box.dataset.loaded) {
      btn.disabled = true; const prev = btn.textContent; btn.textContent = 'Загрузка…';
      try {
        const replies = await fetchGuildReplies(commentId);
        box.innerHTML = replies.length ? replies.map(rp => guildCommentRowHtml(rp, { isReply: true, rootId: commentId })).join('') : '<div class="smgv-note">Ответов нет.</div>';
        box.dataset.loaded = '1';
      } catch (_e) { btn.textContent = prev; btn.disabled = false; guildToast('Не удалось загрузить ответы', false); return; }
      btn.disabled = false;
    }
    box.classList.add('open');
    btn.textContent = 'Скрыть ответы';
  }
  function guildToggleReplyForm(btn) {
    const rootId = btn.dataset.replyTo;
    const isReply = !!btn.closest('.g-comment.g-reply');
    const replyName = btn.dataset.replyName || '';
    const cf = btn.closest('.g-comment-f'); if (!cf) return;
    const existing = cf.nextElementSibling && cf.nextElementSibling.classList.contains('g-reply-form') ? cf.nextElementSibling : null;
    if (existing) { existing.remove(); return; }                          // повторный клик — свернуть
    guildShadow()?.querySelectorAll('.g-reply-form').forEach(f => f.remove()); // одна форма ответа за раз
    const form = document.createElement('div');
    form.className = 'g-cbox g-reply-form';
    form.dataset.replyRoot = rootId;
    form.innerHTML = `<textarea class="g-cinput" data-reply-input rows="2" placeholder="Ваш ответ…"></textarea>
      <div class="g-cbox-actions"><button class="g-send" data-reply-send>Ответить</button><button class="g-linkbtn" data-reply-cancel>Отмена</button><span class="g-cbox-hint">Ctrl+Enter · мин. 4 символа</span></div>`;
    cf.insertAdjacentElement('afterend', form);
    const ta = form.querySelector('textarea');
    if (isReply && replyName) ta.value = '@' + replyName + ', ';
    ta.focus(); ta.selectionStart = ta.selectionEnd = ta.value.length;
  }
  function guildRefreshRepliesCounter(rootRow) {
    const cf = rootRow.querySelector(':scope > .g-comment-b > .g-comment-f');
    const box = rootRow.querySelector(':scope > .g-comment-b > [data-replies-box]');
    if (!cf || !box) return;
    const n = box.querySelectorAll(':scope > .g-comment').length;
    const label = `Посмотреть ${n} ${ruPlural(n, ['ответ', 'ответа', 'ответов'])}`;
    let vb = cf.querySelector('[data-replies]');
    if (!vb) { vb = document.createElement('button'); vb.className = 'g-linkbtn'; vb.dataset.replies = rootRow.dataset.cid; cf.appendChild(vb); }
    vb.dataset.viewLabel = label;
    vb.textContent = box.classList.contains('open') ? 'Скрыть ответы' : label;
  }
  async function guildSubmitReply(sendBtn) {
    const form = sendBtn.closest('.g-cbox'); if (!form) return;
    const ta = form.querySelector('textarea');
    const text = (ta.value || '').trim();
    if (text.replace(/\s/g, '').length < 4) { guildToast('Слишком коротко (мин. 4 символа)', false); ta.focus(); return; }
    const rootId = form.dataset.replyRoot;
    const postId = gpOpenPost && gpOpenPost.id; if (!postId) return;
    const lbl = sendBtn.textContent; sendBtn.disabled = true; ta.disabled = true; sendBtn.textContent = 'Отправка…';
    const res = await guildApi('/api/activity/comments/', 'POST', { post: Number(postId), text, reply_to: Number(rootId) });
    if (!res.ok || !(res.body && res.body.content)) {
      guildToast((res.body && res.body.msg) || 'Не удалось отправить ответ', false);
      sendBtn.disabled = false; ta.disabled = false; sendBtn.textContent = lbl; return;
    }
    const sh = guildShadow();
    const rootRow = sh && sh.querySelector(`.g-comment[data-cid="${rootId}"]`);
    const box = rootRow && rootRow.querySelector(':scope > .g-comment-b > [data-replies-box]');
    if (box) {
      if (!box.dataset.loaded) { box.innerHTML = ''; box.dataset.loaded = '1'; } // ещё не грузили — покажем только новый
      const note = box.querySelector(':scope > .smgv-note'); if (note) note.remove();
      box.insertAdjacentHTML('beforeend', guildCommentRowHtml(res.body.content, { isReply: true, rootId }));
      box.classList.add('open');
      guildRefreshRepliesCounter(rootRow);
    }
    form.remove();
    guildToast('Ответ отправлен', true);
  }
  async function guildSubmitComment(sendBtn) {
    const sh = guildShadow(); if (!sh) return;
    const ta = sh.querySelector('[data-comment-input]'); if (!ta) return;
    const text = (ta.value || '').trim();
    if (text.replace(/\s/g, '').length < 4) { guildToast('Слишком коротко (мин. 4 символа)', false); ta.focus(); return; }
    const postId = gpOpenPost && gpOpenPost.id; if (!postId) return;
    const lbl = sendBtn.textContent; sendBtn.disabled = true; ta.disabled = true; sendBtn.textContent = 'Отправка…';
    const res = await guildApi('/api/activity/comments/', 'POST', { post: Number(postId), text });
    if (!res.ok || !(res.body && res.body.content)) {
      guildToast((res.body && res.body.msg) || 'Не удалось отправить', false);
      sendBtn.disabled = false; ta.disabled = false; sendBtn.textContent = lbl; return;
    }
    if (Array.isArray(gpComments)) gpComments.unshift(res.body.content); else gpComments = [res.body.content];
    if (gpOpenPost) gpOpenPost.count_comments = Number(gpOpenPost.count_comments || 0) + 1;
    const area = sh.querySelector('[data-comments-area]');
    if (area) area.innerHTML = renderCommentsArea(gpComments);
    const pc = sh.querySelector('[data-post-comments]');
    if (pc) pc.textContent = '💬 ' + Number(gpOpenPost.count_comments || (gpComments ? gpComments.length : 0));
    ta.value = ''; ta.disabled = false; sendBtn.disabled = false; sendBtn.textContent = lbl;
    guildToast('Комментарий добавлен', true);
  }

  // CSS для карточки в изолированном shadow-хосте (не конфликтует с сайтом). Карточка — В ПОТОКЕ страницы.
  const GUILD_CARD_CSS = `
    * { box-sizing: border-box; font-family: "Exo 2","Inter","Segoe UI",system-ui,sans-serif; }
    /* Оригинал: внешний контейнер 1280px с внутренней областью 1248px. */
    .smgv-page { width:100%; max-width:1280px; margin:0 auto; padding:6px 16px 40px; }
    .smgv-topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
    .smgv-tabs { display: inline-flex; gap: 4px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.07); border-radius: 11px; padding: 3px; }
    .smgv-tab { text-decoration: none; font-size: 13px; font-weight: 800; color: #aab6cf; border-radius: 8px; padding: 6px 13px; cursor: pointer; transition: background .12s, color .12s; }
    .smgv-tab:hover { color: #eef2fb; }
    .smgv-tab.active { background: rgba(59,130,246,.2); color: #fff; }
    .smgv-btn { border: 1px solid rgba(255,255,255,.14); border-radius: 9px; background: rgba(255,255,255,.06); color: #eef2fb; font: inherit; font-size: 12.5px; font-weight: 850; line-height: 1; padding: 7px 14px; cursor: pointer; transition: filter .12s, background .12s; }
    .smgv-btn:hover { filter: brightness(1.12); }
    .smgv-btn.smgv-chat { text-decoration: none; display: inline-flex; align-items: center; }
    .smgv-btn.smgv-donate, .smgv-btn.smgv-quick { border-color: rgba(255,191,0,.42); background: rgba(255,191,0,.13); color: #ffd777; }
    .smgv-btn.smgv-donate:hover, .smgv-btn.smgv-quick:hover { background: rgba(255,191,0,.22); }
    .smgv-btn.primary { background: linear-gradient(135deg, #3b82f6, #6d5cff); border-color: transparent; color: #fff; box-shadow: 0 6px 16px rgba(59,130,246,.3); }
    .smgv-btn.danger { background: rgba(178,58,72,.18); border-color: rgba(224,90,106,.4); color: #ff9aa6; }
    .smgv-btn.danger:hover { background: rgba(178,58,72,.3); }
    .smgv-wrap { position: relative; overflow: hidden; background: radial-gradient(circle at 88% -10%,rgba(89,116,255,.22),transparent 30%), #16171c; border: 1px solid rgba(151,177,255,.16); border-radius: 18px; box-shadow: 0 24px 60px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.05); color: #f4f7ff; }
    .guild-card { padding: 0; }
    .g-banner { position: relative; min-height: 164px; background: #1a1b20 center/cover no-repeat; display: flex; align-items: flex-end; isolation:isolate; }
    .g-banner:after { content:""; position:absolute; inset:0; z-index:-1; background:radial-gradient(circle at 82% 20%,rgba(118,92,255,.58),transparent 28%); mix-blend-mode:screen; pointer-events:none; }
    .g-banner-grad { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(10,12,18,.73) 0%, rgba(10,12,18,.1) 64%), linear-gradient(0deg, rgba(10,12,18,.94) 0%, rgba(10,12,18,.05) 65%); }
    .g-head { position: relative; display: flex; align-items: flex-end; gap: 13px; padding: 13px 18px; width: 100%; }
    .g-avatar { width: 76px; height: 76px; border-radius: 16px; object-fit: cover; border: 3px solid rgba(255,255,255,.31); background: #27272a; flex: none; box-shadow: 0 10px 30px rgba(0,0,0,.55),0 0 0 5px rgba(126,100,255,.16); }
    .g-title { min-width: 0; }
    .g-eyebrow { display:flex; align-items:center; gap:6px; margin-bottom:6px; font-size:10px; font-weight:900; color:#c6d8ff; letter-spacing:.1em; text-transform:uppercase; text-shadow:0 1px 5px rgba(0,0,0,.6); }
    .g-live-dot { width:7px; height:7px; flex:none; border-radius:50%; background:#6ee7a8; box-shadow:0 0 0 3px rgba(110,231,168,.18),0 0 11px rgba(110,231,168,.7); }
    .g-name { font-weight: 900; font-size: 26px; letter-spacing:-.02em; color: #f4f7ff; line-height: 1.15; text-shadow: 0 2px 8px rgba(0,0,0,.6); overflow: hidden; text-overflow: ellipsis; }
    .g-sub { font-size: 13px; color: #cdd6ea; margin-top: 5px; text-shadow: 0 1px 6px rgba(0,0,0,.6); }
    .g-sub b { color: #7fb2ff; }
    .g-head-chips { display:flex; gap:6px; flex-wrap:wrap; margin-top:9px; }
    .g-head-chips span { border:1px solid rgba(255,255,255,.16); border-radius:999px; background:rgba(11,15,26,.45); backdrop-filter:blur(6px); color:#e8efff; font-size:10.5px; font-weight:780; padding:4px 8px; }
    .g-exp { height: 8px; background: rgba(255,255,255,.08); }
    .g-exp i { display: block; height: 100%; background: linear-gradient(90deg, #3b82f6, #7c5cff); }
    .g-actions { display: flex; align-items: center; justify-content: space-between; gap: 10px 12px; flex-wrap: wrap; padding: 14px 18px 4px; }
    .g-actions-main { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .g-actions-side { display: flex; align-items: center; gap: 8px; }
    .g-greeting { display:flex; gap:10px; margin:10px 18px 2px; padding:11px 13px; border:1px solid rgba(185,140,255,.24); border-radius:12px; background:linear-gradient(115deg,rgba(123,92,255,.14),rgba(255,255,255,.025)); }
    .g-greeting > span { display:flex; align-items:center; justify-content:center; flex:none; width:27px; height:27px; border-radius:9px; background:rgba(185,140,255,.18); color:#d5b9ff; font-size:14px; }
    .g-greeting div { min-width:0; }
    .g-greeting b { display:block; color:#ece5ff; font-size:11px; font-weight:900; text-transform:uppercase; letter-spacing:.04em; }
    .g-greeting p { margin:3px 0 0; color:#bac5dc; font-size:12.5px; line-height:1.4; white-space:pre-wrap; }
    .g-act-group { display: inline-flex; align-items: stretch; box-shadow: 0 4px 12px rgba(255,191,0,.1); border-radius: 9px; }
    .g-act-group .smgv-btn { border-radius: 0; }
    .g-act-group .smgv-btn.smgv-donate { border-top-left-radius: 9px; border-bottom-left-radius: 9px; }
    .g-act-group .smgv-btn.smgv-quick { border-top-right-radius: 9px; border-bottom-right-radius: 9px; border-left: 1px solid rgba(255,191,0,.32); }
    .g-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px,1fr)); gap: 10px; padding: 16px 18px 6px; }
    .g-stat { position:relative; overflow:hidden; background: linear-gradient(135deg,rgba(255,255,255,.065),rgba(255,255,255,.022)); border: 1px solid rgba(255,255,255,.09); border-radius: 12px; padding: 11px 13px; min-width: 0; box-shadow:inset 0 1px 0 rgba(255,255,255,.03); }
    .g-stat:before { content:""; position:absolute; width:65px; height:65px; border-radius:50%; right:-28px; top:-35px; background:rgba(101,128,255,.08); }
    .g-stat.g-stat-full { border-color:rgba(251,146,60,.42); background:linear-gradient(135deg,rgba(251,146,60,.13),rgba(255,255,255,.025)); }
    .g-stat.g-stat-full b, .g-stat.g-stat-full small { color:#ffd08a; }
    .g-stat span { display: block; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #8f9ab7; font-weight: 800; }
    .g-stat b { display: block; font-size: 20px; font-weight: 950; color: #f4f7ff; line-height: 1.2; margin-top: 4px; }
    .g-stat small { display: block; font-size: 10.5px; color: #7a879e; margin-top: 2px; }
    .g-sec { padding: 18px 18px 0; font-size: 11px; font-weight: 900; text-transform: uppercase; letter-spacing: .06em; color: #8f9ab7; }
    /* тон по типу бонуса */
    .gt-coins   { --tc:#f2c14e; --tb:rgba(242,193,78,.16);  --tbd:rgba(242,193,78,.34); }
    .gt-cards   { --tc:#b98cff; --tb:rgba(185,140,255,.16); --tbd:rgba(185,140,255,.34); }
    .gt-members { --tc:#7fb2ff; --tb:rgba(127,178,255,.16); --tbd:rgba(127,178,255,.34); }
    .gt-packs   { --tc:#6ee7a8; --tb:rgba(110,231,168,.16); --tbd:rgba(110,231,168,.34); }
    .gt-points  { --tc:#5fd6e6; --tb:rgba(95,214,230,.16);  --tbd:rgba(95,214,230,.34); }
    .gt-mul     { --tc:#aab6cf; --tb:rgba(255,255,255,.08); --tbd:rgba(255,255,255,.16); }
    .g-subsec { padding: 11px 18px 0; font-size: 11px; font-weight: 800; color: #74809a; letter-spacing: .02em; }
    .g-chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 7px 18px 0; }
    .g-chip { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 800; color: #eaf0fb; background: rgba(255,255,255,.03); border: 1px solid var(--tbd); border-radius: 999px; padding: 4px 13px 4px 4px; }
    .g-chip i { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; background: var(--tb); box-shadow: inset 0 0 0 1px var(--tbd); font-size: 12px; font-style: normal; }
    .g-main-bonuses { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:9px; padding:10px 18px 0; }
    .g-main-bonus { position:relative; overflow:hidden; display:grid; grid-template-columns:30px 1fr; grid-template-rows:auto auto; column-gap:8px; padding:10px 11px; border:1px solid var(--tbd); border-radius:12px; background:linear-gradient(135deg,var(--tb),rgba(255,255,255,.02)); }
    .g-main-bonus i { grid-row:1 / 3; display:grid; place-items:center; width:30px; height:30px; border-radius:10px; background:var(--tb); font-style:normal; }
    .g-main-bonus span { color:#aebbd0; font-size:10px; font-weight:850; text-transform:uppercase; letter-spacing:.04em; }
    .g-main-bonus b { color:var(--tc); font-size:13px; font-weight:950; margin-top:2px; white-space:nowrap; }
    .g-bonus-more { margin:11px 18px 0; border:1px solid rgba(255,255,255,.09); border-radius:11px; background:rgba(255,255,255,.02); }
    .g-bonus-more summary { display:flex; align-items:center; justify-content:space-between; cursor:pointer; padding:9px 11px; color:#aebbd0; font-size:11px; font-weight:850; list-style:none; }
    .g-bonus-more summary::-webkit-details-marker { display:none; }
    .g-bonus-more[open] summary span { transform:rotate(180deg); }
    .g-bonus-more .g-chips { padding:0 11px 11px; }
    .g-perks { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px,1fr)); gap: 9px; padding: 10px 18px 0; }
    .g-perk { position: relative; display: flex; align-items: center; gap: 11px; width:100%; text-align:left; color:inherit; font:inherit; background: linear-gradient(135deg, var(--tb), rgba(255,255,255,.015)); border: 1px solid var(--tbd); border-radius: 13px; padding: 10px 12px; min-width: 0; cursor:pointer; transition: transform .12s ease, box-shadow .12s ease; }
    .g-perk:hover { transform: translateY(-2px); box-shadow: 0 8px 22px rgba(0,0,0,.35); }
    .g-perk-ic { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 11px; background: var(--tb); box-shadow: inset 0 0 0 1px var(--tbd); font-size: 18px; flex: none; }
    .g-perk-tx { min-width: 0; flex: 1; }
    .g-perk-tx b { display: block; font-size: 13px; color: #f4f7ff; font-weight: 850; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g-perk-tx small { display: block; font-size: 11.5px; color: var(--tc); font-weight: 700; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g-perk-detail { display:none; margin:7px 0 1px; color:#bdc9dc; font-size:11.5px; font-weight:600; line-height:1.4; white-space:normal; }
    .g-perk-detail em { color:var(--tc); font-style:normal; font-weight:800; }
    .g-perk.expanded { align-items:flex-start; }
    .g-perk.expanded .g-perk-detail { display:block; }
    .g-perk.expanded .g-perk-more { transform:rotate(180deg); }
    .g-perk-more { flex:none; color:#aebbd0; font-size:14px; transition:transform .15s ease; }
    .g-lvl { flex: none; font-size: 11px; font-weight: 900; color: #0d0e12; background: var(--tc); border-radius: 7px; padding: 3px 8px; }
    .g-members { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px,1fr)); gap: 5px 12px; padding: 10px 18px 18px; }
    .g-member { position: relative; display: flex; align-items: center; gap: 10px; padding: 7px 11px; border-radius: 11px; border: 1px solid rgba(255,255,255,.05); background: linear-gradient(90deg, rgba(242,193,78,.11) var(--pct,0%), rgba(255,255,255,.02) var(--pct,0%)); transition: border-color .12s ease, transform .1s ease; text-decoration: none; color: inherit; cursor: pointer; }
    .g-member:hover { border-color: rgba(127,178,255,.4); transform: translateY(-1px); }
    .g-members-more { padding: 12px 18px 4px; }
    .g-members-more .smgv-btn { width: 100%; text-align: center; }
    .g-my-contribution { display:flex; align-items:baseline; gap:8px; margin:16px 18px 0; padding:10px 12px; border:1px solid rgba(110,231,168,.27); border-radius:12px; background:linear-gradient(100deg,rgba(110,231,168,.12),rgba(59,130,246,.06)); }
    .g-my-contribution span { color:#9db2cb; font-size:11px; font-weight:850; text-transform:uppercase; letter-spacing:.05em; }
    .g-my-contribution b { color:#6ee7a8; font-size:16px; font-weight:950; }
    .g-my-contribution small { margin-left:auto; color:#aebbd0; font-size:11px; font-weight:700; }
    .g-members-head { display:flex; align-items:end; justify-content:space-between; gap:10px; padding:0 18px; }
    .g-members-head .g-sec { padding-left:0; padding-right:0; }
    .g-member-sort { display:inline-flex; gap:3px; padding:3px; border:1px solid rgba(255,255,255,.09); border-radius:9px; background:rgba(255,255,255,.035); }
    .g-member-sort button { border:0; border-radius:6px; padding:5px 8px; background:transparent; color:#9eacc3; font:inherit; font-size:10px; font-weight:850; cursor:pointer; }
    .g-member-sort button.active { color:#fff; background:rgba(99,130,255,.32); box-shadow:0 2px 8px rgba(0,0,0,.2); }
    .g-rank { flex: none; width: 22px; text-align: center; font-size: 12px; font-weight: 900; color: #7a879e; }
    .g-rank.g-medal { font-size: 17px; }
    .g-ava { position: relative; flex: none; line-height: 0; }
    .g-crown { position: absolute; top: -7px; right: -6px; font-size: 12px; filter: drop-shadow(0 1px 2px rgba(0,0,0,.7)); }
    .g-member-tx { min-width: 0; flex: 1; }
    .g-member-tx b { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #eef2fb; font-weight: 800; min-width: 0; }
    .g-mname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g-role-tag { flex: none; font-size: 8.5px; font-weight: 900; text-transform: uppercase; letter-spacing: .03em; padding: 1px 6px; border-radius: 6px; }
    .g-role-tag.creator { color: #0d0e12; background: #f2c14e; }
    .g-role-tag.admin { color: #cbd8ff; background: rgba(127,178,255,.24); }
    .g-member-tx small { display: block; font-size: 10.5px; color: #7a879e; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g-coins { display: inline-flex; align-items: center; gap: 3px; font-size: 13.5px; font-weight: 900; color: #f2c14e; flex: none; }
    .g-coins i { font-style: normal; font-size: 11px; }
    .g-desc { padding: 10px 18px 20px; font-size: 13.5px; color: #cdd6ea; white-space: pre-wrap; line-height: 1.6; }
    /* Обсуждения */
    .smgv-note { padding: 16px 18px 22px; font-size: 13.5px; color: #aab6cf; }
    .smgv-note a { color: #9fc0ff; }
    .g-posts { display: flex; flex-direction: column; gap: 12px; padding: 12px 18px 20px; }
    .g-post { background: rgba(255,255,255,.028); border: 1px solid rgba(255,255,255,.07); border-radius: 14px; padding: 13px 15px; }
    .g-post-head { display: flex; align-items: center; gap: 10px; }
    .g-post-meta { min-width: 0; flex: 1; }
    .g-post-meta b { display: flex; align-items: center; gap: 6px; font-size: 13.5px; color: #eef2fb; font-weight: 850; }
    .g-post-meta small { display: block; font-size: 11px; color: #7a879e; margin-top: 1px; }
    .g-prem { font-size: 8.5px; font-weight: 900; color: #0d0e12; background: linear-gradient(135deg,#4aa6ff,#2563eb); border-radius: 5px; padding: 1px 5px; color: #fff; }
    .g-post-tag { flex: none; font-size: 10px; font-weight: 800; color: #b98cff; background: rgba(185,140,255,.14); border: 1px solid rgba(185,140,255,.28); border-radius: 999px; padding: 3px 9px; }
    .g-post-h { margin-top: 9px; font-size: 14.5px; font-weight: 900; color: #f4f7ff; }
    .g-post-text { margin-top: 7px; font-size: 13.5px; color: #d6deee; white-space: pre-wrap; line-height: 1.55; word-break: break-word; }
    .g-post-img { margin-top: 10px; }
    .g-post-img a { display: inline-block; max-width: 100%; }
    .g-post-img img { display: block; max-width: 100%; max-height: 440px; width: auto; border-radius: 12px; border: 1px solid rgba(255,255,255,.08); background: #0f1013; object-fit: contain; cursor: zoom-in; }
    .g-post-detail .g-post-img img { max-height: 680px; }
    .g-comment-img { margin-top: 7px; }
    .g-comment-img img { display: block; max-width: 100%; max-height: 300px; border-radius: 10px; border: 1px solid rgba(255,255,255,.08); background: #0f1013; cursor: zoom-in; }
    .g-post-foot { display: flex; align-items: center; gap: 16px; margin-top: 12px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,.06); }
    .g-post-stat { font-size: 12.5px; font-weight: 800; color: #aab6cf; }
    .g-post-open { margin-left: auto; text-decoration: none; border: 1px solid rgba(59,130,246,.28); background: rgba(59,130,246,.1); border-radius: 8px; padding: 5px 11px; font: inherit; font-size: 12px; font-weight: 800; color: #9fc0ff; cursor: pointer; }
    .g-post-open:hover { background: rgba(59,130,246,.2); color: #cfe0ff; }
    /* Пост детально + комментарии */
    .g-post-back { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 18px 0; }
    .g-post-detail { margin: 12px 18px 0; }
    .g-post-detail .g-post-text { -webkit-line-clamp: unset; }
    .g-comments { display: flex; flex-direction: column; gap: 10px; padding: 10px 18px 20px; }
    .g-comment { display: flex; gap: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.025); border: 1px solid rgba(255,255,255,.06); }
    .g-comment.pinned { border-color: rgba(242,193,78,.35); background: rgba(242,193,78,.06); }
    .g-comment-b { min-width: 0; flex: 1; }
    .g-comment-h { display: flex; align-items: center; gap: 7px; }
    .g-comment-h b { font-size: 12.5px; color: #eef2fb; font-weight: 850; }
    .g-cbadge { font-size: 8.5px; font-weight: 900; text-transform: uppercase; color: #0d0e12; background: #f2c14e; border-radius: 5px; padding: 1px 6px; }
    .g-cpin { font-size: 11px; }
    .g-comment-tx { margin-top: 5px; font-size: 12.5px; color: #d6deee; white-space: pre-wrap; line-height: 1.5; word-break: break-word; }
    .g-comment-f { display: flex; align-items: center; gap: 10px; margin-top: 7px; flex-wrap: wrap; }
    /* Голоса (лайк/дизлайк) поста и комментов */
    .g-vote { display: inline-flex; align-items: center; gap: 6px; }
    .g-vbtn { display: inline-flex; align-items: center; gap: 5px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.04); color: #aab6cf; border-radius: 9px; padding: 4px 9px; font: inherit; font-size: 12px; font-weight: 850; line-height: 1; cursor: pointer; transition: background .12s, color .12s, border-color .12s, transform .08s; }
    .g-vbtn:hover { filter: brightness(1.15); }
    .g-vbtn:active { transform: scale(.94); }
    .g-vbtn[disabled] { opacity: .55; cursor: default; }
    .g-vbtn.like.on { background: rgba(59,130,246,.2); border-color: rgba(59,130,246,.55); color: #9fc0ff; }
    .g-vbtn.dislike.on { background: rgba(239,83,80,.16); border-color: rgba(239,83,80,.5); color: #ff9a97; }
    .g-vbtn .g-vc { font-variant-numeric: tabular-nums; }
    /* Текстовые кнопки-ссылки (Ответить / Посмотреть ответы) */
    .g-linkbtn { border: 0; background: none; color: #9fc0ff; font: inherit; font-size: 12px; font-weight: 800; cursor: pointer; padding: 4px 2px; border-radius: 6px; transition: color .12s; }
    .g-linkbtn:hover { color: #cfe0ff; text-decoration: underline; }
    .g-linkbtn.g-danger { color: #ff9a97; }
    /* Поле ввода коммента/ответа */
    .g-cbox { margin-top: 9px; }
    .g-newcomment { padding: 12px 18px 4px; }
    .g-cinput { width: 100%; box-sizing: border-box; resize: vertical; min-height: 44px; max-height: 200px; border: 1px solid rgba(255,255,255,.14); background: #0f1013; color: #eef2fb; border-radius: 10px; padding: 9px 11px; font: inherit; font-size: 12.5px; line-height: 1.45; outline: none; transition: border-color .12s; }
    .g-cinput:focus { border-color: rgba(59,130,246,.6); }
    .g-cinput::placeholder { color: #6b768c; }
    .g-cbox-actions { display: flex; align-items: center; gap: 8px; margin-top: 7px; }
    .g-send { border: 1px solid rgba(59,130,246,.4); background: rgba(59,130,246,.16); color: #cfe0ff; border-radius: 9px; padding: 6px 15px; font: inherit; font-size: 12px; font-weight: 850; cursor: pointer; transition: background .12s, filter .12s; }
    .g-send:hover { background: rgba(59,130,246,.28); }
    .g-send[disabled] { opacity: .55; cursor: default; }
    .g-cbox-hint { font-size: 11px; color: #6b768c; margin-left: auto; }
    /* Ветка ответов */
    .g-replies { margin-top: 9px; padding-left: 12px; border-left: 2px solid rgba(59,130,246,.25); display: none; flex-direction: column; gap: 9px; }
    .g-replies.open { display: flex; }
    .g-reply { background: rgba(255,255,255,.02); }
    /* Compact guild canvas; roster rows keep their own avatars and frames. */
    :host { color-scheme:dark; }
    button { font-family:inherit; }
    button:focus-visible, a:focus-visible, summary:focus-visible { outline:2px solid #89b6ff; outline-offset:3px; }
    .smgv-page { max-width:1180px; padding:12px 16px 32px; font-size:13px; line-height:1.45; }
    .smgv-topbar { margin-bottom:12px; }
    .smgv-tabs { border:0; background:#1c2028; border-radius:10px; }
    .smgv-tab { border:0; background:transparent; padding:8px 14px; font:inherit; font-weight:650; }
    .smgv-tab.active { color:#eaf2ff; background:#303d57; }
    .smgv-wrap { background:#171b22; border-color:#2b323e; border-radius:16px; box-shadow:0 12px 36px #0003; }
    .g-banner { min-height:154px; }
    .g-banner:after { background:linear-gradient(110deg,#14203399,transparent); mix-blend-mode:normal; }
    .g-banner-grad { background:linear-gradient(90deg,#0f1725e6,#10172444),linear-gradient(0deg,#171b22,transparent); }
    .g-head { padding:24px; gap:18px; align-items:center; }
    .g-avatar { width:88px; height:88px; border-radius:20px; border:2px solid #ffffff38; box-shadow:0 4px 20px #0004; }
    .g-name { font-size:25px; line-height:1.25; overflow-wrap:anywhere; }
    .g-eyebrow { font-size:10px; letter-spacing:.07em; font-weight:650; }
    .g-head-chips { margin-top:8px; }
    .g-head-chips span { background:#141e2a99; border-color:#ffffff18; font-size:11px; font-weight:550; }
    .g-exp { height:3px; }
    .g-exp i { background:linear-gradient(90deg,#79aaff,#b1a1f4); }
    .g-actions { padding:16px 24px 0; }
    .smgv-btn { padding:8px 12px; font-size:12px; font-weight:650; box-shadow:none; }
    .smgv-btn.danger { background:transparent; border-color:#583b43; color:#df9ca6; }
    .g-stats { grid-template-columns:repeat(4,minmax(0,1fr)); gap:0; padding:20px 24px; }
    .g-stat, .g-stat.g-stat-full { background:none; border:0; border-radius:0; padding:0 18px; box-shadow:none; }
    .g-stat:first-child { padding-left:0; }
    .g-stat + .g-stat { border-left:1px solid #ffffff14; }
    .g-stat:before { display:none; }
    .g-stat span { font-size:10px; color:#9aa8bc; letter-spacing:.04em; }
    .g-stat b { font-size:19px; font-weight:700; margin-top:5px; }
    .g-stat small { color:#9aa8bc; }
    .g-body { display:grid; grid-template-columns:minmax(0,1fr) minmax(280px,340px); gap:28px; padding:0 24px 24px; border-top:1px solid #ffffff10; }
    .g-overview, .g-roster { min-width:0; }
    .g-roster { border-left:1px solid #ffffff10; padding-left:22px; padding-top:18px; }
    .g-sec { padding:20px 0 0; color:#d8e2f0; font-size:13px; text-transform:none; letter-spacing:0; font-weight:650; }
    .g-sec > span { font-weight:500; color:#97a5b9; margin-left:4px; }
    .g-main-bonuses { grid-template-columns:repeat(auto-fit,minmax(130px,1fr)); gap:10px; padding:10px 0 0; }
    .g-main-bonus { border:0; border-radius:9px; background:var(--tb); padding:10px; }
    .g-main-bonus b { font-size:15px; font-weight:700; white-space:normal; }
    .g-main-bonus span { color:#c4cedc; font-size:10px; }
    .g-bonus-more { margin:12px 0 0; border:0; border-bottom:1px solid #ffffff10; border-radius:0; background:none; }
    .g-bonus-more summary { padding:8px 0; }
    .g-bonus-more .g-chips { padding:0 0 10px; }
    .g-chip { border:0; border-radius:6px; padding:3px 8px 3px 3px; font-size:11px; }
    .g-perks { grid-template-columns:repeat(2,minmax(0,1fr)); gap:0 16px; padding:6px 0 0; }
    .g-perk { border:0; border-bottom:1px solid #ffffff0d; border-radius:0; background:none; padding:12px 0; gap:8px; align-items:flex-start; }
    .g-perk:hover { transform:none; box-shadow:none; background:#ffffff04; }
    .g-perk-ic { width:28px; height:28px; border-radius:8px; font-size:14px; }
    .g-perk-tx b { font-size:12px; white-space:normal; font-weight:650; }
    .g-perk-tx small { font-size:11px; white-space:normal; }
    .g-perk-detail { font-size:11px; font-weight:400; }
    .g-lvl { font-size:10px; padding:2px 5px; color:var(--tc); background:var(--tb); font-weight:600; }
    .g-greeting, .g-description { display:block; margin:16px 0 0; border:0; border-bottom:1px solid #ffffff10; border-radius:0; background:none; padding:0 0 10px; }
    .g-greeting summary, .g-description summary { display:flex; justify-content:space-between; gap:8px; cursor:pointer; color:#c9d4e7; font-size:12px; font-weight:600; list-style:none; }
    .g-greeting summary::-webkit-details-marker, .g-description summary::-webkit-details-marker { display:none; }
    details[open] > summary > span { transform:rotate(180deg); }
    .g-greeting p, .g-desc { padding:10px 0 0; margin:0; color:#aab8ca; font-size:12px; line-height:1.65; overflow-wrap:anywhere; white-space:pre-wrap; }
    .g-my-contribution { padding:0 0 12px; margin:0 0 12px; gap:6px; background:none; border:0; border-bottom:1px solid #ffffff10; border-radius:0; flex-wrap:wrap; }
    .g-my-contribution b { font-size:14px; }
    .g-my-contribution small { font-size:10px; }
    .g-members-head { padding:0; align-items:center; flex-wrap:wrap; gap:8px; }
    .g-members-head .g-sec { padding:0; }
    .g-member-sort { border:0; padding:2px; background:#ffffff05; }
    .g-member-sort button { padding:5px 7px; font-weight:600; }
    .g-members { grid-template-columns:minmax(0,1fr); gap:0; padding:10px 0 0; }
    .g-member { border:0; border-bottom:1px solid #ffffff0b; border-radius:0; background:none; padding:10px 0; gap:9px; }
    .g-member:hover { background:#ffffff06; transform:none; }
    .g-member-tx b { font-size:12px; font-weight:600; gap:4px; flex-wrap:wrap; }
    .g-mname { max-width:100%; }
    .g-member-tx small { color:#92a0b5; }
    .g-member .g-ava { width:32px; height:32px; }
    .g-member .g-ava > img, .g-member .g-ava > video, .g-member .g-ava > .g-avatar-empty { width:32px!important; height:32px!important; object-fit:cover; border-radius:8px!important; }
    .g-member .g-ava > .g-avatar-frame { position:absolute; inset:0; width:100%!important; height:100%!important; object-fit:contain; pointer-events:none; }
    .g-rank { width:18px; font-size:10px; }
    .g-rank.g-medal { font-size:14px; }
    .g-role-tag { font-size:8px; padding:1px 4px; }
    .g-coins { font-size:12px; font-weight:650; }
    .g-members-more { padding-top:12px; text-align:center; }
    .g-members-scroll { max-height:clamp(300px,56vh,560px); overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; margin-top:8px; padding-right:6px; }
    [data-guild-scroll] { scrollbar-width:thin; scrollbar-color:#4b5b74 transparent; }
    [data-guild-scroll]::-webkit-scrollbar { width:6px; height:6px; }
    [data-guild-scroll]::-webkit-scrollbar-thumb { background:#4b5b74; border-radius:6px; }
    [data-guild-scroll]:focus-visible { outline:2px solid #89b6ff; outline-offset:2px; }
    .g-posts { gap:0; padding:0 22px 18px; }
    .g-post { background:none; border:0; border-bottom:1px solid #ffffff10; border-radius:0; padding:18px 0; }
    .g-post-text { font-size:13px; }
    .g-post:not(.g-post-detail) .g-post-text { display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; overflow:hidden; }
    .g-post:not(.g-post-detail) .g-post-img img { max-height:180px; }
    .g-discussions { display:grid; grid-template-columns:minmax(0,1fr); height:clamp(460px,72vh,760px); min-height:0; }
    .g-discussion-heading { display:flex; align-items:center; gap:10px; padding:20px; }
    .g-discussion-heading h2 { margin:0; font-size:16px; font-weight:650; }
    .g-discussion-heading > span { padding:2px 7px; border-radius:6px; background:#ffffff0b; color:#a7b6cc; font-size:11px; }
    .g-thread-nav { display:flex; flex-direction:column; min-height:0; min-width:0; }
    .g-thread-scroll { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; align-content:start; padding:0 20px 20px; overflow:auto; overscroll-behavior:contain; }
    .g-thread { display:flex; flex-direction:column; gap:8px; text-align:left; padding:14px; color:#dce6f5; background:#ffffff03; border:1px solid #ffffff0c; border-radius:10px; font:inherit; cursor:pointer; min-width:0; }
    .g-thread:hover { background:#ffffff07; border-color:#ffffff20; }
    .g-thread.selected { border-color:#6f97d555; background:#6f97d511; }
    .g-thread-top { display:flex; align-items:center; gap:8px; min-width:0; }
    .g-thread-author { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#a8b6ca; font-size:11px; }
    .g-thread-pin { margin-left:auto; font-size:11px; }
    .g-thread-title { font-size:14px; font-weight:650; line-height:1.4; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .g-thread-preview { font-size:12px; line-height:1.5; color:#98a8bd; overflow-wrap:anywhere; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .g-thread-meta { display:flex; flex-wrap:wrap; gap:10px; color:#899bb4; font-size:10px; margin-top:auto; padding-top:3px; }
    .g-thread-meta time { margin-right:auto; }
    .g-thread-reader { display:none; min-width:0; min-height:0; }
    .g-discussions.has-selection { grid-template-columns:300px minmax(0,1fr); }
    .has-selection .g-thread-nav { border-right:1px solid #ffffff10; }
    .has-selection .g-thread-reader { display:block; }
    .has-selection .g-thread-scroll { display:flex; flex-direction:column; padding:0 12px 12px; gap:0; }
    .has-selection .g-thread { flex-shrink:0; padding:12px 10px; border:0; border-bottom:1px solid #ffffff0c; border-radius:0; }
    .has-selection .g-thread-title { font-size:12px; }
    .has-selection .g-thread-preview { font-size:11px; }
    .g-reader-scroll { height:100%; overflow:auto; overscroll-behavior:contain; scrollbar-gutter:stable; padding:0 22px 22px; }
    .g-reader-scroll .g-post-back { padding:16px 0; border-bottom:1px solid #ffffff10; }
    .g-reader-label { color:#8ea0ba; font-size:10px; text-transform:uppercase; letter-spacing:.05em; }
    .g-reader-scroll .g-post-detail { margin:0; padding:20px 0; }
    .g-reader-scroll .g-post-h { font-size:21px; line-height:1.3; margin-top:16px; }
    .g-reader-scroll .g-post-text { font-size:13px; line-height:1.75; margin-top:12px; overflow-wrap:anywhere; }
    .g-reader-scroll .g-post-img img { max-height:360px; }
    .g-reader-scroll .g-newcomment { padding:16px 0; }
    .g-reader-scroll .g-comments { padding:12px 0 0; gap:0; }
    .g-reader-scroll .g-comment { padding:14px 0; border:0; border-top:1px solid #ffffff10; border-radius:0; background:none; }
    .g-reader-scroll .g-comment-h { flex-wrap:wrap; }
    .g-reader-scroll .g-comment-tx { overflow-wrap:anywhere; }
    .g-reader-scroll .g-post-meta b { flex-wrap:wrap; }
    .g-reader-scroll .smgv-note { padding:16px 0; font-size:12px; }
    .g-discussion-state { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; min-height:280px; padding:32px 20px; color:#9eafc6; text-align:center; }
    .g-discussion-state h2 { color:#dde6f4; margin:0; font-size:17px; }
    .g-discussion-state p { margin:0; font-size:12px; }
    .g-discussion-symbol { font-size:28px; opacity:.6; margin-bottom:4px; }
    @media(max-width:880px) {
      .g-body { grid-template-columns:minmax(0,1fr); gap:18px; }
      .g-roster { padding:18px 0 0; border-left:0; border-top:1px solid #ffffff10; }
      .g-members { grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:22px; }
      .g-discussions.has-selection { grid-template-columns:250px minmax(0,1fr); }
      .g-reader-scroll { padding:0 16px 16px; }
    }
    @media(max-width:700px) {
      .g-discussions, .g-discussions.has-selection { height:clamp(440px,75vh,720px); grid-template-columns:minmax(0,1fr); }
      .has-selection .g-thread-nav { display:none; }
      .g-thread-scroll { grid-template-columns:minmax(0,1fr); padding:0 14px 14px; }
    }
    @media(max-width:560px) {
      .smgv-page { padding:8px 8px 24px; }
      .smgv-topbar { gap:8px; }.smgv-tabs { flex:1; }.smgv-tab { flex:1; padding:8px; font-size:12px; }
      .g-head { padding:18px 16px; gap:12px; }.g-avatar { width:60px; height:60px; border-radius:14px; }
      .g-name { font-size:19px; }.g-banner { min-height:140px; }.g-head-chips span { font-size:10px; }
      .g-actions { padding:12px 16px 0; }.g-stats { padding:18px 16px; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px 0; }
      .g-stat:nth-child(3) { border-left:0; padding-left:0; }.g-stat b { font-size:17px; }
      .g-body { padding:0 16px 18px; }.g-perks,.g-members { grid-template-columns:minmax(0,1fr); }
      .g-main-bonuses { grid-template-columns:repeat(auto-fit,minmax(100px,1fr)); }.g-main-bonus b { font-size:13px; }
      .g-my-contribution small { margin-left:auto; }.g-role-tag { font-size:8px; }
    }
    @media(max-width:360px) { .g-head { padding-block:14px; } }
    @media(prefers-reduced-motion:reduce) { *, *:before, *:after { transition:none!important; animation:none!important; } }
    video, img { max-width: 100%; }
  `;

  // Guild view uses a portal outside the site's React tree. The native block
  // keeps its nodes and media; only its visibility and reserved height change.
  async function fetchGuildDataCached(dir) {
    if (gpCacheDir === dir && gpCache) return gpCache;
    const data = await fetchGuildData(dir);
    gpCacheDir = dir; gpCache = data;
    // Плитка личного вклада не должна задерживать первую отрисовку карточки.
    if (data.c.is_member) getMyUserId().then(myId => {
      if (!myId || gpCacheDir !== dir || !gpCache) return;
      gpCache.myId = myId;
      if (gpDir === dir) reinjectGuild();
    }).catch(() => {});
    return data;
  }
  function guildContentRoot() {
    return globalThis.SailorGuildPage?.contentRoot() || null;
  }
  function guildAboutDir() {
    return globalThis.SailorGuildPage?.aboutDir() || null;
  }
  function syncGuildHide() {
    globalThis.SailorGuildPage?.sync();
  }
  function removeGuildHost() {
    globalThis.SailorGuildPage?.clear();
  }
  function injectGuildHost(dir, data) {
    if (guildAboutDir() !== dir || state?.settings?.guildOnPage === false || gpFailedDir === dir || !guildContentRoot()) return false;
    const host = document.createElement('div');
    host.id = 'rh-guild-host';
    host.style.cssText = 'width:100%;';
    const c = data.c;
    const gdir = c.dir || dir;
    const onPosts = gpTab === 'posts';
    const inner = onPosts
      ? buildGuildPostsInner(gdir, gpPosts, gpPostsLoading)
      : buildGuildCardInner(c, data.members, data.myId);
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = `<style>${GUILD_CARD_CSS}</style>
      <div class="smgv-page">
        <div class="smgv-topbar">
          <div class="smgv-tabs">
            <button class="smgv-tab ${onPosts ? '' : 'active'}" data-guild-tab="about">🏰 О гильдии</button>
            ${state?.settings?.guildShowPosts !== false ? `<button class="smgv-tab ${onPosts ? 'active' : ''}" data-guild-tab="posts">💬 Обсуждения</button>` : ''}
          </div>
        </div>
        <div class="smgv-wrap">${inner}</div>
      </div>`;
    sh.querySelector('[data-guild-donate]')?.addEventListener('click', () => openGuildDonateModal(gdir, c.name));
    sh.querySelector('[data-guild-quick]')?.addEventListener('click', (e) => guildQuickDonate(gdir, e.currentTarget));
    sh.querySelectorAll('[data-guild-act]').forEach(b => b.addEventListener('click', () => guildMemberAction(gdir, b.dataset.guildAct, c.is_public)));
    sh.querySelectorAll('[data-guild-tab]').forEach(b => b.addEventListener('click', () => switchGuildTab(gdir, b.dataset.guildTab)));
    sh.querySelectorAll('[data-perk-expand]').forEach(b => {
      b.setAttribute('aria-expanded', 'false');
      b.addEventListener('click', () => b.setAttribute('aria-expanded', String(b.classList.toggle('expanded'))));
    });
    sh.querySelectorAll('[data-members-sort]').forEach(b => b.addEventListener('click', () => { gpMemberSort = b.dataset.membersSort === 'roles' ? 'roles' : 'coins'; reinjectGuild(); }));
    sh.querySelectorAll('[data-post-open]').forEach(b => b.addEventListener('click', () => openGuildPost(gdir, b.dataset.postOpen)));
    sh.querySelector('[data-posts-retry]')?.addEventListener('click', () => loadGuildPosts(gdir));
    sh.querySelector('[data-comments-retry]')?.addEventListener('click', () => { if (gpOpenPost) openGuildPost(gdir, gpOpenPost.id); });
    sh.querySelector('[data-post-back]')?.addEventListener('click', closeGuildPost);
    sh.querySelector('[data-members-expand]')?.addEventListener('click', () => { gpMembersExpanded = !gpMembersExpanded; reinjectGuild(); });
    // Интерактив детали поста (голоса/ответы/комменты) — делегирование: работает и для динамически добавленных узлов.
    sh.addEventListener('click', (e) => {
      const t = e.target;
      const pv = t.closest('[data-pvote]'); if (pv) { guildVotePost(pv.dataset.pvote, Number(pv.dataset.vtype), pv); return; }
      const cv = t.closest('[data-cvote]'); if (cv) { guildVoteComment(cv.dataset.cvote, Number(cv.dataset.vtype), cv); return; }
      const rs = t.closest('[data-reply-send]'); if (rs) { guildSubmitReply(rs); return; }
      const rc = t.closest('[data-reply-cancel]'); if (rc) { rc.closest('.g-cbox')?.remove(); return; }
      const rt = t.closest('[data-reply-to]'); if (rt) { guildToggleReplyForm(rt); return; }
      const vr = t.closest('[data-replies]'); if (vr) { guildToggleReplies(vr.dataset.replies, vr); return; }
      const cs = t.closest('[data-comment-send]'); if (cs) { guildSubmitComment(cs); return; }
    });
    sh.addEventListener('keydown', (e) => {
      if (!((e.ctrlKey || e.metaKey) && e.key === 'Enter')) return;
      const t = e.target;
      if (t.matches && t.matches('[data-comment-input]')) { const b = sh.querySelector('[data-comment-send]'); if (b) guildSubmitComment(b); }
      else if (t.matches && t.matches('[data-reply-input]')) { const b = t.closest('.g-cbox')?.querySelector('[data-reply-send]'); if (b) guildSubmitReply(b); }
    });
    return globalThis.SailorGuildPage.mount(host, dir);
  }
  // Вступить/покинуть/отменить заявку. Вступить/заявка = POST /api/v2/clubs/{dir}/ (пусто); покинуть/отмена = /leave/.
  async function guildMemberAction(dir, act, isPublic) {
    if (act === 'leave' && !window.confirm('Покинуть гильдию?')) return;
    if (act === 'cancel' && !window.confirm('Отменить заявку на вступление?')) return;
    const path = (act === 'leave' || act === 'cancel') ? 'leave/' : '';
    try {
      const r = await apiFetch(location.origin + '/api/v2/clubs/' + encodeURIComponent(dir) + '/' + path, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}'
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        const raw = j?.detail?.[0]?.message ?? j?.detail ?? j?.error ?? ('Ошибка ' + r.status);
        guildToast(String(raw).replace(/[[\]']/g, ''), false);
        return;
      }
      guildToast(act === 'join' ? (isPublic ? 'Вы вступили в гильдию' : 'Заявка отправлена') : act === 'cancel' ? 'Заявка отменена' : 'Вы покинули гильдию', true);
      gpCache = null; gpCacheDir = ''; gpDir = '';   // сброс кэша → перерисуем с новым статусом
      await applyGuildCard();
    } catch (_e) {
      guildToast('Сеть недоступна', false);
    }
  }
  function guildToast(msg, ok) {
    const t = document.createElement('div');
    t.textContent = msg;
    t.style.cssText = `position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:100000;padding:11px 18px;border-radius:12px;font:600 13px/1.35 "Exo 2","Inter",system-ui,sans-serif;color:#fff;max-width:90vw;box-shadow:0 12px 34px rgba(0,0,0,.45);background:${ok ? '#1f8a4c' : '#b23a48'};`;
    document.body.appendChild(t);
    setTimeout(() => { t.style.transition = 'opacity .4s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 2600);
  }
  // Донат молний в гильдию (общая логика для модалки И быстрой кнопки). Поле `coins`, но это ⚡ (204).
  async function guildDonate(dir, n) {
    const r = await apiFetch(location.origin + '/api/v2/clubs/' + encodeURIComponent(dir) + '/donate/', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coins: n })
    });
    if (!r.ok && r.status !== 204) {
      let j = null; try { j = await r.json(); } catch (_e) { /* нет тела */ }
      const raw = j?.detail?.[0]?.message ?? j?.detail ?? j?.error ?? ('Ошибка ' + r.status);
      return { ok: false, error: String(raw).replace(/[[\]']/g, '') };
    }
    return { ok: true };
  }
  // Своя «быстрая сумма» взноса — в localStorage; кнопка «⚡сумма» в шапке шлёт её в один клик.
  function guildQuickAmount() { const n = Math.floor(Number(localStorage.getItem('rh-guild-donate-quick')) || 0); return n > 0 ? n : 0; }
  function setGuildQuickAmount(n) { try { if (n > 0) localStorage.setItem('rh-guild-donate-quick', String(n)); else localStorage.removeItem('rh-guild-donate-quick'); } catch (_e) {} }
  let gpQuickBusy = false;
  async function guildQuickDonate(dir, btn) {
    const n = guildQuickAmount();
    if (!n || gpQuickBusy) return;
    gpQuickBusy = true;
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '⚡ …'; }
    const res = await guildDonate(dir, n).catch(() => ({ ok: false, error: 'Сеть недоступна' }));
    gpQuickBusy = false;
    if (!res.ok) { guildToast(res.error || 'Не удалось внести взнос', false); if (btn) { btn.disabled = false; btn.textContent = label; } return; }
    guildToast(`Быстрый взнос ⚡${n} отправлен`, true);
    gpCache = null; gpCacheDir = ''; gpDir = '';
    await applyGuildCard();
  }

  // Модалка «Взнос в гильдию»: донат молний. Самодостаточный оверлей в documentElement (свой shadow+CSS)
  // — не зависит от карточки и её ре-рендеров. Внутри — настройка своей «быстрой суммы».
  async function openGuildDonateModal(dir, guildName) {
    document.getElementById('rh-guild-donate')?.remove();
    const host = document.createElement('div');
    host.id = 'rh-guild-donate';
    document.documentElement.appendChild(host);
    const sh = host.attachShadow({ mode: 'open' });
    const close = () => host.remove();
    let balance = null;
    const render = (busy, err) => {
      const quick = guildQuickAmount();
      sh.innerHTML = `<style>
        :host { all: initial; }
        * { box-sizing: border-box; }
        .ov { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center; padding: 20px; overflow: auto; background: rgba(6,7,10,.62); font-family: "Exo 2","Inter",system-ui,sans-serif; }
        .mo { width: min(420px, 100%); max-height: calc(100vh - 40px); overflow-y: auto; overflow-x: hidden; background: #16171c; border: 1px solid rgba(255,255,255,.1); border-radius: 18px; box-shadow: 0 30px 90px rgba(0,0,0,.6); padding: 20px; color: #eef2fb; }
        .hd { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .hd b { font-size: 17px; font-weight: 900; }
        .x { border: 0; background: rgba(255,255,255,.06); color: #cdd6e6; width: 30px; height: 30px; border-radius: 9px; cursor: pointer; font-size: 14px; flex: none; }
        .x:hover { background: rgba(255,255,255,.12); }
        .sub { color: #8a93a6; font-size: 12.5px; margin: 2px 0 14px; }
        .bal { display: flex; align-items: center; justify-content: space-between; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); border-radius: 11px; padding: 10px 13px; font-size: 13px; font-weight: 700; margin-bottom: 14px; }
        .bal b { color: #ffd777; font-weight: 900; }
        .lbl { font-size: 12px; font-weight: 800; color: #aab6cf; margin-bottom: 6px; }
        .amt { width: 100%; padding: 11px 13px; border-radius: 11px; background: #0f1013; border: 1px solid rgba(255,255,255,.12); color: #fff; font: inherit; font-size: 15px; font-weight: 800; outline: none; }
        .amt:focus { border-color: rgba(255,191,0,.5); }
        .presets { display: flex; gap: 8px; margin-top: 10px; }
        .presets button { flex: 1; padding: 8px 0; border-radius: 9px; border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.05); color: #ffd777; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
        .presets button:hover { background: rgba(255,191,0,.15); }
        .qk { margin-top: 16px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,.08); }
        .qk-lbl { font-size: 12px; font-weight: 800; color: #ffd777; margin-bottom: 7px; }
        .qk-lbl b { color: #fff; }
        .qk-row { display: flex; gap: 8px; }
        .qkamt { flex: 1; min-width: 0; padding: 9px 12px; border-radius: 10px; background: #0f1013; border: 1px solid rgba(255,255,255,.12); color: #fff; font: inherit; font-size: 14px; font-weight: 700; outline: none; }
        .qkamt:focus { border-color: rgba(255,191,0,.5); }
        .qk-save { border: 1px solid rgba(255,191,0,.42); background: rgba(255,191,0,.13); color: #ffd777; border-radius: 10px; padding: 0 14px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; flex: none; }
        .qk-save:hover { background: rgba(255,191,0,.22); }
        .qk-clear { border: 1px solid rgba(255,255,255,.12); background: rgba(255,255,255,.05); color: #cdd6e6; border-radius: 10px; padding: 0 12px; font: inherit; cursor: pointer; flex: none; }
        .qk-hint { font-size: 11px; color: #7a879e; margin-top: 8px; line-height: 1.4; }
        .err { margin-top: 12px; font-size: 12.5px; color: #ffb4bc; background: rgba(239,68,68,.1); border: 1px solid rgba(239,68,68,.3); border-radius: 9px; padding: 8px 11px; }
        .send { width: 100%; margin-top: 16px; padding: 12px; border: 0; border-radius: 12px; background: #3b82f6; color: #fff; font: inherit; font-size: 14px; font-weight: 900; cursor: pointer; }
        .send:hover { background: #2f6fe0; }
        .send:disabled { opacity: .6; cursor: default; }
      </style>
      <div class="ov" data-ov>
        <div class="mo">
          <div class="hd"><b>Взнос в гильдию</b><button class="x" data-x>✕</button></div>
          <div class="sub">${escapeHtml(guildName || dir)}</div>
          <div class="bal"><span>Твой баланс молний</span><b>⚡ ${balance == null ? '…' : fmtK(balance)}</b></div>
          <div class="lbl">Сумма молний</div>
          <input class="amt" type="number" min="1" step="1" placeholder="Сколько молний внести…" ${busy ? 'disabled' : ''}>
          <div class="presets">${[10, 50, 100, 500].map(v => `<button data-p="${v}" ${busy ? 'disabled' : ''}>⚡ ${v}</button>`).join('')}</div>
          <div class="qk">
            <div class="qk-lbl">⚡ Своя быстрая кнопка${quick ? ` — сейчас <b>${quick}</b>` : ''}</div>
            <div class="qk-row">
              <input class="qkamt" type="number" min="1" step="1" placeholder="Сумма для быстрой кнопки…" value="${quick || ''}" ${busy ? 'disabled' : ''}>
              <button class="qk-save" data-qk-save ${busy ? 'disabled' : ''}>Сохранить</button>
              ${quick ? `<button class="qk-clear" data-qk-clear title="Убрать быструю кнопку" ${busy ? 'disabled' : ''}>✕</button>` : ''}
            </div>
            <div class="qk-hint">Кнопка «⚡сумма» появится в шапке гильдии — один клик мгновенно отправит её (без открытия окна).</div>
          </div>
          ${err ? `<div class="err">${escapeHtml(err)}</div>` : ''}
          <button class="send" data-send ${busy ? 'disabled' : ''}>${busy ? 'Отправляю…' : 'Отправить'}</button>
        </div>
      </div>`;
      const amt = sh.querySelector('.amt');
      sh.querySelector('[data-x]').onclick = close;
      sh.querySelector('[data-ov]').onclick = e => { if (e.target.hasAttribute('data-ov')) close(); };
      sh.querySelectorAll('[data-p]').forEach(b => { b.onclick = () => { amt.value = b.dataset.p; amt.focus(); }; });
      sh.querySelector('[data-qk-save]')?.addEventListener('click', () => {
        const v = Math.floor(Number(sh.querySelector('.qkamt').value) || 0);
        if (v <= 0) { render(false, 'Введи сумму для быстрой кнопки (больше 0).'); return; }
        setGuildQuickAmount(v);
        guildToast(`Быстрая кнопка: ⚡${v}`, true);
        reinjectGuild();          // обновить шапку карточки — появится/сменится кнопка ⚡N
        render(false);            // обновить окно (покажет текущее значение + «Убрать»)
      });
      sh.querySelector('[data-qk-clear]')?.addEventListener('click', () => {
        setGuildQuickAmount(0);
        guildToast('Быстрая кнопка убрана', true);
        reinjectGuild();
        render(false);
      });
      sh.querySelector('[data-send]').onclick = async () => {
        const n = Math.floor(Number(amt.value) || 0);
        if (n <= 0) { render(false, 'Введи сумму молний (больше 0).'); return; }
        if (balance != null && n > balance) { render(false, `Недостаточно молний (у тебя ${fmtK(balance)}).`); return; }
        render(true);
        const res = await guildDonate(dir, n).catch(() => ({ ok: false, error: 'Сеть недоступна' }));
        if (!res.ok) { render(false, res.error || 'Не удалось внести взнос'); return; }
        close();
        guildToast(`Взнос ⚡${n} отправлен в гильдию`, true);
        gpCache = null; gpCacheDir = ''; gpDir = '';   // сброс кэша → карточка перерисуется со свежим вкладом
        await applyGuildCard();
      };
    };
    render(false);
    // Баланс молний — тот же эндпоинт, что и в норме (balance_free + balance_paid).
    try {
      const b = await apiFetch(location.origin + '/api/v2/billing/lightning-balance/', { credentials: 'include' }).then(r => r.json()).catch(() => null);
      const cc = b?.content || b || {};
      balance = Number(cc.balance_free || 0) + Number(cc.balance_paid || 0);
      if (document.getElementById('rh-guild-donate')) render(false);
    } catch (_e) { /* баланс не критичен — сервер проверит */ }
  }

  async function applyGuildCard() {
    syncGuildHide();
    const s = state?.settings || {};
    // Both overview and direct discussion URLs use this view when enabled.
    const dir = guildAboutDir();
    if (s.guildOnPage === false || !dir) { removeGuildHost(); gpDir = ''; gpRoute = ''; return; }
    if (gpFailedDir && gpFailedDir !== dir) gpFailedDir = '';
    if (gpFailedDir === dir) { removeGuildHost(); gpDir = ''; return; }
    const host = document.getElementById('rh-guild-host');
    const routeChanged = gpRoute !== location.pathname;
    if (gpDir === dir && host && !routeChanged) return;
    if (gpFetching) return;
    if (dir !== gpCacheDir) { gpPosts = null; gpPostsDir = ''; gpPostsRequest = null; gpPostsLoading = false; gpPostsError = ''; gpMembersExpanded = false; }
    if (routeChanged) {
      gpRoute = location.pathname;
      gpTab = /\/posts\/?$/i.test(gpRoute) && s.guildShowPosts !== false ? 'posts' : 'about';
      gpOpenPost = null; gpComments = null; gpCommentsError = '';
    }
    gpFetching = true;
    try {
      const data = await fetchGuildDataCached(dir);
      if (injectGuildHost(dir, data)) gpDir = dir;               // успех только если контейнер найден
      if (guildAboutDir() === dir && gpTab === 'posts' && gpPostsDir !== dir && !gpPostsLoading) loadGuildPosts(dir);
    } catch (_e) {
      if (guildAboutDir() !== dir) return;
      // Не оставляем пустую страницу: новая версия не загрузилась — немедленно
      // возвращаем оригинал. Повтор будет после перезагрузки/смены гильдии.
      gpFailedDir = dir;
      removeGuildHost();
      gpDir = '';
      guildToast('Новая версия гильдии не загрузилась — показан оригинал.', false);
    } finally {
      gpFetching = false;
    }
  }

  function peopleTab() {
    if (peopleView === 'trade' && peopleSelected) return peopleTradeView();
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Поиск людей</h3><p>Введи ник — покажем профиль. Дальше: заявка в друзья, обмен картами или открыть профиль.</p></div></div>
        <div class="promo-input-row">
          <input type="text" class="promo-input" data-people-input placeholder="Ник пользователя" value="${escapeHtml(peopleQuery)}" ${peopleBusy ? 'disabled' : ''} autocomplete="off" spellcheck="false">
          <button class="primary" data-action="people-search" ${peopleBusy ? 'disabled' : ''}>Найти</button>
        </div>
        ${peopleMsg ? `<div class="promo-result ${peopleMsg.ok ? 'info' : 'err'}">${escapeHtml(peopleMsg.msg)}</div>` : ''}
      </section>
      ${peopleSelected ? peopleProfileCard(peopleSelected) : ''}
      ${peopleResults.length ? peopleResultsList() : ''}`;
  }
  function peopleResultsList() {
    const rows = peopleResults.map(u => `
      <button class="people-hit ${peopleSelected && peopleSelected.id === u.id ? 'sel' : ''}" data-people-select="${u.id}">
        <img src="${escapeHtml(mediaUrl(u.avatar?.mid || u.avatar?.high))}" alt="" onerror="this.style.visibility='hidden'">
        <div><b>${escapeHtml(u.username)}</b><small>${escapeHtml(u.tagline || ('#' + u.id))}</small></div>
        ${u.is_premium ? '<span class="people-prem">Prem</span>' : ''}
      </button>`).join('');
    return `<section class="panel-card"><div class="section-head"><div><h3>Результаты (${peopleResults.length})</h3><p>Нажми, чтобы выбрать.</p></div></div><div class="people-hits" data-scroll-key="people-hits">${rows}</div></section>`;
  }
  function peopleProfileCard(u) {
    return `
      <section class="panel-card people-profile" data-scroll-key="people-profile">
        <div class="people-prof-head">
          <div class="people-avatar-wrap">
            <img class="people-avatar" src="${escapeHtml(mediaUrl(u.avatar?.high || u.avatar?.mid))}" alt="" onerror="this.style.visibility='hidden'">
            ${u.frame?.high ? `<img class="people-frame" src="${escapeHtml(mediaUrl(u.frame.high))}" alt="">` : ''}
          </div>
          <div class="people-prof-info">
            <div class="people-name">${escapeHtml(u.username)} ${u.is_premium ? '<span class="people-prem">Premium</span>' : ''}</div>
            <div class="people-tag">${escapeHtml(u.tagline || '')}</div>
            <div class="muted small">ID ${u.id}${u.main_club ? ' · клуб: ' + escapeHtml(u.main_club.name) : ''}</div>
          </div>
        </div>
        <div class="action-row">
          <button class="primary" data-action="people-friend" ${peopleBusy ? 'disabled' : ''}>➕ Заявка в друзья</button>
          <button data-action="people-trade" ${peopleBusy ? 'disabled' : ''}>🔄 Отправить трейд</button>
          <a class="ghost people-open" href="${escapeHtml(location.origin + '/user/' + u.id)}" target="_blank" rel="noopener">🔗 Открыть профиль</a>
        </div>
      </section>`;
  }
  function peopleTradeView() {
    const u = peopleSelected;
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Обмен с ${escapeHtml(u.username)}</h3><p>Отметь карты: слева — что отдаёшь, справа — что хочешь. Потом комментарий и «Отправить».</p></div>
        <button class="ghost" data-action="people-trade-back" style="margin:0">← Назад</button></div>
        ${peopleMsg ? `<div class="promo-result ${peopleMsg.ok ? 'info' : 'err'}">${escapeHtml(peopleMsg.msg)}</div>` : ''}
        ${peopleCardsBusy ? '<div class="muted small">Загружаю инвентарь…</div>' : `
        <div class="trade-sort-row">
          <label>Сортировка:</label>
          <select data-people-sort>
            <option value="new" ${peopleSort === 'new' ? 'selected' : ''}>Новые</option>
            <option value="power" ${peopleSort === 'power' ? 'selected' : ''}>Сила ↓</option>
            <option value="rank" ${peopleSort === 'rank' ? 'selected' : ''}>Ранг ↓</option>
            <option value="enh" ${peopleSort === 'enh' ? 'selected' : ''}>Прокачка ↓</option>
          </select>
        </div>
        <div class="trade-grids">
          <div class="trade-col">
            <div class="trade-col-h">Я отдаю (${peopleGive.size})</div>
            ${peopleCardGrid(peopleMyCards, 'give')}
          </div>
          <div class="trade-col">
            <div class="trade-col-h">Хочу забрать (${peopleWant.size})</div>
            ${peopleCardGrid(peopleTheirCards, 'want')}
          </div>
        </div>
        <textarea class="promo-input people-comment" data-people-comment rows="2" placeholder="Комментарий к обмену (необязательно)">${escapeHtml(peopleComment)}</textarea>
        <div class="action-row"><button class="primary" data-action="people-send-trade" ${peopleBusy ? 'disabled' : ''}>Отправить обмен</button></div>`}
      </section>`;
  }
  function peopleCardGrid(cards, side) {
    if (!cards.length) return '<div class="muted small">Обменных карт нет.</div>';
    const set = side === 'give' ? peopleGive : peopleWant;
    const hasMore = side === 'give' ? peopleMyHasMore : peopleTheirHasMore;
    const grid = `<div class="trade-grid" data-scroll-key="trade-${side}">${sortTradeCards(cards).map(it => {
      const img = mediaUrl(it.card?.cover?.mid || it.card?.cover?.high);
      const rank = String(it.card?.rank || '').replace('rank_', '').toUpperCase();
      return `<button class="trade-card ${set.has(it.id) ? 'sel' : ''}" data-people-card="${side}:${it.id}" title="ID ${it.id}">
        <img src="${escapeHtml(img)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <span class="trade-rank">${escapeHtml(rank)}${it.enhancement ? ' +' + it.enhancement : ''}</span>
      </button>`;
    }).join('')}</div>`;
    const loadAll = hasMore ? `<button class="ghost trade-loadall" data-people-loadall="${side}" ${peopleLoadingAll ? 'disabled' : ''} style="width:100%;margin-top:6px">${peopleLoadingAll ? 'Загружаю…' : `Загрузить все (${cards.length}+) ⬇`}</button>` : `<div class="muted small" style="margin-top:4px;text-align:center">Все карты загружены (${cards.length})</div>`;
    return grid + loadAll;
  }

  // ===== Мурим — эвент «Карточные бои» (API slug card-battle, /murim-cards) =====
  let murim = null;              // {profile, squad, locations, daily, rewards, points}
  let murimProfileError = '';
  let murimWorker = null;        // persisted service-worker state (v0.8+)
  let murimSubTab = 'overview';
  let murimBusy = false;
  let murimStop = false;
  let murimLog = [];
  let murimAutoOn = false;
  let murimAutoTimer = null;
  let murimPools = null;               // кэш каталога 3 паков: {awId: [poolCards]} (карты, что могут выпасть)
  let murimPoolsLoading = false;
  let murimPoolsPromise = null;        // один общий запрос: не допускает render→Promise.resolve→render loop
  let murimPoolsError = '';
  const MURIM_DUST_PAGE_SIZE = 30;
  const murimDustVisible = { 1: MURIM_DUST_PAGE_SIZE, 2: MURIM_DUST_PAGE_SIZE, 3: MURIM_DUST_PAGE_SIZE };
  // 3 пака базара = «пробуждённые колоды» эвента (awakened_deck id). poolCard.id === owned.card_id (шаблон).
  const MURIM_PACKS = [
    { awId: 3, name: 'Три Бедствия Цзянху' },
    { awId: 2, name: 'Нефритовая Стезя' },
    { awId: 1, name: 'Багровый Завет' }
  ];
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

  // Автоматикой владеет только service worker через chrome.alarms. Контент-скрипт
  // не поднимает дублирующий interval даже на короткое время при старте страницы.

  function murimCsrf() { return document.cookie.match(/(?:^|; )csrftoken=([^;]+)/)?.[1] || ''; }
  // Эндпоинты эвента — origin-aware, куки + X-CSRFToken (как в игре). Подтверждено живьём.
  async function murimApi(path, { method = 'GET', body, base = '/api/v2/events/card-battle/' } = {}) {
    const doFetch = () => apiFetch(location.origin + base + path, {
      method,
      credentials: 'include',
      headers: { Accept: 'application/json', ...(body != null ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-CSRFToken': murimCsrf() } : {}) },
      body: body != null ? JSON.stringify(body) : undefined
    });
    const isDdg = t => /ddos-guard|js-challenge|Checking your browser/i.test(String(t || ''));
    let res, text = '';
    for (let ddg = 0; ddg <= 3; ddg += 1) {
      res = await doFetch();
      text = await res.text().catch(() => '');
      // DDoS-Guard челлендж (403 c HTML) — пауза и повтор, запрос до API не дошёл.
      if (res.status === 403 && isDdg(text) && ddg < 3) { await murimSleep(1000 * (ddg + 1)); continue; }
      break;
    }
    let data = null; try { data = JSON.parse(text); } catch (_e) {}
    if (!res.ok) {
      if (res.status === 403 && isDdg(text)) throw new Error('DDoS-Guard: обнови страницу remanga.org в этой вкладке и повтори.');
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

  // cards/ ПАГИНИРОВАН (по 20/стр; у аккаунта бывают сотни карт — тут 300). Тянем ВСЕ страницы,
  // иначе видим только первые 20 → авто-сборка отряда пропускает сильные карты с задних страниц
  // (баг: ставила 889/936 вместо S-карт 1040/1010, которые лежали на 2-3 стр).
  async function murimFetchAllCards() {
    const all = [];
    const first = await murimApi('cards/?count=100&page=1').catch(() => null);
    if (!first) return all;
    all.push(...((first.results) || []));
    // Derive total pages from count/next; cap at 30 to stay safe.
    let totalPages = first.next ? 30 : 1;
    if (first.count) totalPages = Math.min(30, Math.ceil(Number(first.count) / 100));
    // Fetch remaining pages in parallel batches instead of one-by-one.
    for (let start = 2; start <= totalPages; start += 5) {
      const pages = [];
      for (let p = start; p < start + 5 && p <= totalPages; p++) pages.push(p);
      const results = await Promise.all(pages.map(p => murimApi('cards/?count=100&page=' + p).catch(() => null)));
      let stop = false;
      for (const r of results) {
        const res = (r && r.results) || [];
        all.push(...res);
        if (!r || !r.next || !res.length) stop = true;
      }
      if (stop) break;
    }
    return all;
  }
  async function loadMurim() {
    const [profileResult, squad, locations, daily, rewards, points, cards, worker] = await Promise.all([
      murimApi('profile/').then(value => ({ value }), error => ({ error })),
      murimApi('squad/').catch(() => null),
      murimApi('locations/').catch(() => []),
      murimApi('daily/').catch(() => []),
      murimApi('rewards/').catch(() => null),
      murimApi('eventpoint-balance/', { base: '/api/v2/events/' }).catch(() => ({ balance: 0 })),
      murimFetchAllCards().catch(() => []),
      send('rh_murim_server_status').catch(() => null)
    ]);
    const profile = profileResult?.value ?? null;
    murimProfileError = profileResult?.error ? String(profileResult.error.message || profileResult.error) : '';
    murim = { profile, squad, locations, daily, rewards, points, cards: Array.isArray(cards) ? cards : [] };
    murimWorker = worker;
    const restoredSettings = applyMurimWorkerConfig(worker?.config);
    if (restoredSettings) {
      send('rh_save_settings', { settings: { ...restoredSettings, siteOrigin: location.origin } }).catch(() => {});
    }
  }

  // Авто-сборка отряда: ставит 5 СИЛЬНЕЙШИХ валидных карт из всех имеющихся, заменяя слабых.
  // Поле карты — inventory_card_id (=cards[].id). Пишем только в слоты без «нужной» карты, чтобы
  // не двигать уже стоящие лучшие (иначе образуются дыры).
  async function murimAutoSquad() {
    const [squad, allCards] = await Promise.all([murimApi('squad/'), murimFetchAllCards()]);
    const cards = (allCards || []).filter(c => c.is_awakened && !c.is_broken && c.skill);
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
      ni += 1; await murimSleep(300);
    }
    return changed;
  }

  // Авто-рейд: каждый заход перечитывает локации и бьёт САМУЮ ВЫСОКУЮ доступную с зелёной отметкой
  // (safe: green-forecast; max: любая ≠ no_chance), пока хватает энергии. silent — не спамить «нет целей»
  // (для минутного авто-мониторинга). Возвращает {won, pts, dropped}.
  async function murimAutoRaid(silent = false, maxRaids = 60) {
    let won = 0, pts = 0, dropped = 0;
    // Локации + энергию читаем ОДИН раз в начале. Форкасты статичны в пределах прогона (отряд не меняется —
    // пересборка идёт ПОСЛЕ рейд-лупа), поэтому перечитываем локации только после ПЕРВОГО клира (victory-бонус
    // может сдвинуть форкасты выше). Энергию ведём локально (рейды только тратят). Раньше был profile+locations
    // GET на КАЖДОЙ итерации — по 2 лишних запроса на рейд.
    const profile = await murimApi('profile/').catch(() => null);
    if (!profile) return { won, pts, dropped };
    let locations = await murimApi('locations/').catch(() => []);
    let energy = Number(profile.energy_current || 0);
    for (let i = 0; i < maxRaids && !murimStop; i += 1) {
      // Все зелёные (проходимые по режиму) разблокированные локации — НЕЗАВИСИМО от энергии.
      const greens = locations.filter(l => l.unlocked && murimRaidOk(l.forecast));
      if (!greens.length) {
        if (!silent && i === 0) murimLogMsg(murimRaidMode() === 'safe' ? 'Рейд: нет локаций с зелёным (гарантированным) уровнем — усиль отряд или включи режим «максимально доступный».' : 'Рейд: нет проходимых локаций (везде шанс 0 — усиль отряд).');
        break;
      }
      // Цель — САМАЯ ВЫСОКАЯ зелёная (больше очков; непройденная даёт first-награду).
      const target = greens.slice().sort((a, b) => b.order - a.order)[0];
      // Не хватает энергии на высшую зелёную — КОПИМ, не сливаем на низшие локации.
      if (Number(target.energy_cost) > energy) {
        if (!silent && i === 0) murimLogMsg(`Рейд: коплю энергию на «${target.name}» (нужно ⚡${target.energy_cost}, есть ${energy}) — не трачу на низшие локации.`);
        break;
      }
      const wasCleared = !!target.cleared;
      try {
        const res = await murimApi(`locations/${target.id}/raid/`, { method: 'POST', body: {} });
        if (res.status === 'won') {
          won += 1; pts += Number(res.event_points_earned || 0);
          energy -= Number(target.energy_cost || 0);
          target.cleared = true;
          if (res.drop_inventory_card_id) dropped += 1;
          murimLogMsg(`⚔ «${target.name}»: победа +${res.event_points_earned || 0} оч${res.drop_inventory_card_id ? ' · 🎴карта!' : ''}`);
          // Первый клир локации → victory-бонус мог поднять форкасты выше: перечитываем локации.
          if (!wasCleared) locations = await murimApi('locations/').catch(() => locations);
        } else { murimLogMsg(`⚔ «${target.name}»: ${res.status || 'проигрыш'} — стоп`); break; }
      } catch (e) { murimLogMsg(`⚔ «${target.name}»: ${e.message}`); break; }
      await murimSleep(450);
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
    return apiFetch(location.origin + path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRFToken': murimCsrf() }, body: JSON.stringify(body) });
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
      const cat = await (await apiFetch(location.origin + '/api/v2/search/catalog/?count=15&page=1&ordering=-rating', { credentials: 'include' })).json();
      const titles = (cat.content || cat.results || []).filter(t => t && t.dir);
      const collected = await Promise.allSettled(titles.map(async t => {
        const out = [];
        try {
          const td = await (await apiFetch(location.origin + '/api/v2/titles/' + t.dir + '/', { credentials: 'include' })).json();
          const branchId = (((td.content && td.content.branches) || td.branches || [])[0] || {}).id;
          if (!branchId) return out;
          const ch = await (await apiFetch(location.origin + '/api/v2/titles/chapters/?branch_id=' + branchId + '&count=6&ordering=index&user_data=1', { credentials: 'include' })).json();
          for (const c of (ch.content || ch.results || [])) { if (c && c.id && !c.is_paid) out.push(c.id); }
        } catch (_e) {}
        return out;
      }));
      for (const r of collected) {
        if (r.status !== 'fulfilled') continue;
        for (const id of r.value) { if (ids.length >= n) break; ids.push(id); }
        if (ids.length >= n) break;
      }
    } catch (_e) {}
    return ids.slice(0, n);
  }
  async function murimReadChapters() {
    const daily = await murimApi('daily/').catch(() => []);
    const readTask = daily.filter(t => t.category === 'read_chapters' && !t.is_claimed && t.progress < t.target_value).sort((a, b) => b.target_value - a.target_value)[0];
    if (!readTask) return 0;
    const target = Number(readTask.target_value);
    let progress = Number(readTask.progress);
    const chapters = await murimCollectChapters((target - progress) + 8);
    if (!chapters.length) { murimLogMsg('Чтение: не нашёл глав.'); return 0; }
    let read = 0;
    // Прогресс ведём ЛОКАЛЬНО (+1 за прочитанную главу) и сверяем с daily/ раз в 3 главы — вдруг
    // глава уже была прочитана и не засчиталась. Раньше daily/ дёргался ПЕРЕД каждой главой (лишний GET).
    for (const id of chapters) {
      if (murimStop || progress >= target) break;
      try { await murimReadOneChapter(id); read += 1; progress += 1; murimLogMsg(`📖 Чтение для заданий: ${Math.min(progress, target)}/${target}`); }
      catch (e) { murimLogMsg('Чтение: ' + e.message); }
      if (read % 3 === 0 && progress < target) {
        const t = (await murimApi('daily/').catch(() => [])).find(x => x.id === readTask.id);
        if (t) progress = Number(t.progress);
      }
      await murimSleep(450);
    }
    return read;
  }

  // Фарм-цикл: чтение read-дейликов → рейды (высшая зелёная локация, пока есть энергия) → при дропе
  // карты пересобрать отряд → забрать выполненные задания. silent — тихо (для минутного авто-мониторинга).
  async function murimFarmCycle(silent = false) {
    // Чтение (для read-дейликов) и рейды (PvE) НЕЗАВИСИМЫ → гоним ПАРАЛЛЕЛЬНО (≈2× быстрее полный цикл).
    const [read, res] = await Promise.all([
      murimReadChapters().catch(e => { murimLogMsg('Чтение: ' + e.message); return 0; }),
      murimAutoRaid(silent)
    ]);
    if (res.dropped > 0) { const ch = await murimAutoSquad().catch(() => 0); if (ch) murimLogMsg(`Отряд обновлён: +${ch} карт.`); }
    if (read > 0 || res.won > 0) await murimClaimDaily().catch(() => {});
    if (state.settings.murimAutoDust === true) await murimAutoDustRun(silent).catch(() => {});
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
  function murimAnyAuto() {
    return ['murimDailyAuto', 'murimRaidAuto', 'murimPvp', 'murimCatacombsAuto', 'murimPotionsAuto', 'murimScrollsAuto']
      .some(key => state.settings[key] === true);
  }

  async function runMurim(fn) {
    if (murimBusy) return;
    murimBusy = true; murimStop = false; render(true);
    try { await fn(); } catch (e) { murimLogMsg('Ошибка: ' + (e.message || e)); }
    murimBusy = false;
    await loadMurim().catch(() => {});
    render(true);
  }

  async function runMurimServer(modes, options = {}) {
    if (murimBusy) return null;
    murimBusy = true;
    murimStop = false;
    render(true);
    try {
      const result = await send('rh_murim_server_run', {
        options: {
          modes,
          config: {
            raidMode: murimRaidMode(),
            catacombStars: Number(state.settings.murimCatacombStars || 1),
            catacombMiniGamePolicy: state.settings.murimCatacombMiniGamePolicy || 'pause',
            ...options
          }
        }
      });
      murimLogMsg('Серверный цикл завершён. Состояние подтверждено через API.');
      return result;
    } catch (error) {
      murimLogMsg(`Серверный цикл: ${error?.message || error}`);
      throw error;
    } finally {
      murimBusy = false;
      await loadMurim().catch(() => {});
      render(true);
    }
  }

  async function murimRunEverythingHybrid() {
    // Reading tasks use the already battle-tested chapter pipeline; every
    // event mutation after that is delegated to the persisted API worker.
    await murimReadChapters().catch(error => murimLogMsg(`Чтение: ${error?.message || error}`));
    return send('rh_murim_server_run', {
      options: {
        modes: {
          autoSquad: true,
          autoDaily: true,
          autoRaid: true,
          autoPotions: state.settings.murimPotionsAuto === true,
          autoCatacombs: true,
          autoScrolls: state.settings.murimScrollsAuto === true,
          autoPvp: true
        },
        config: {
          raidMode: murimRaidMode(),
          catacombStars: Number(state.settings.murimCatacombStars || 1),
          catacombMiniGamePolicy: state.settings.murimCatacombMiniGamePolicy || 'pause'
        }
      }
    });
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
    // v0.8+: one persisted service-worker owns all automatic mutations. Local
    // page timers are stopped to prevent duplicate raids after tab wake-up.
    stopMurimAuto();
    stopMurimPvpLoop();
    const nonDailyAutoOn = ['murimRaidAuto', 'murimPvp', 'murimCatacombsAuto', 'murimPotionsAuto', 'murimScrollsAuto']
      .some(key => state.settings[key] === true);
    const config = {
      enabled: murimAnyAuto(),
      autoSquad: nonDailyAutoOn,
      autoDaily: state.settings.murimDailyAuto === true,
      autoRaid: state.settings.murimRaidAuto === true,
      autoPvp: state.settings.murimPvp === true,
      autoCatacombs: state.settings.murimCatacombsAuto === true,
      autoPotions: state.settings.murimPotionsAuto === true,
      autoScrolls: state.settings.murimScrollsAuto === true,
      raidMode: murimRaidMode(),
      catacombStars: Number(state.settings.murimCatacombStars || 1),
      catacombMiniGamePolicy: state.settings.murimCatacombMiniGamePolicy || 'pause'
    };
    send('rh_murim_server_configure', { config }).then(worker => {
      murimWorker = worker;
      if (localTab === 'murim') render(true);
    }).catch(showError);
  }
  // Сверка после загрузки state (init читает только флаг rh-murim-auto). Без немедленного прогона.
  let murimReconcileStarted = false;
  function applyMurimWorkerConfig(config) {
    if (!state?.settings || !config) return null;
    const patch = {
      murimRaidAuto: config.autoRaid === true,
      murimPvp: config.autoPvp === true,
      murimCatacombsAuto: config.autoCatacombs === true,
      murimPotionsAuto: config.autoPotions === true,
      murimScrollsAuto: config.autoScrolls === true,
      murimRaidMode: config.raidMode === 'max' ? 'max' : 'safe',
      murimCatacombStars: Number(config.catacombStars || 1),
      murimCatacombMiniGamePolicy: config.catacombMiniGamePolicy || 'pause'
    };
    let changed = false;
    for (const [key, value] of Object.entries(patch)) {
      if (state.settings[key] !== value) changed = true;
      state.settings[key] = value;
    }
    return changed ? patch : null;
  }

  // The v2 worker/sync config is the source of truth on startup. This is
  // essential after reinstall: background.js creates disabled legacy defaults,
  // and pushing those defaults back would otherwise erase restored sync data.
  async function murimReconcileAuto() {
    if (!state?.settings) return;
    stopMurimAuto();
    stopMurimPvpLoop();
    if (murimWorker?.config) applyMurimWorkerConfig(murimWorker.config);
    if (murimReconcileStarted) return;
    murimReconcileStarted = true;
    try {
      const worker = await send('rh_murim_server_status');
      if (!worker?.config) throw new Error('Murim worker is unavailable');
      murimWorker = worker;
      const restoredSettings = applyMurimWorkerConfig(worker.config);
      try { chrome.storage.local.set({ [MURIM_STORE_KEY]: worker.config.enabled === true }); } catch (_error) {}
      if (restoredSettings) {
        await send('rh_save_settings', { settings: { ...restoredSettings, siteOrigin: location.origin } });
        if (panelOpen && localTab === 'murim') render(true);
      }
    } catch (_error) {
      murimReconcileStarted = false;
    }
  }

  function murimTab() {
    const subs = [['overview', 'Обзор'], ['raids', 'Рейды'], ['daily', 'Задания'], ['catacombs', 'Катакомбы'], ['pvp', 'Лига/PvP'], ['squad', 'Отряд'], ['enhance', 'Заточка'], ['worker', 'Автомат'], ['dust', 'Распыл']];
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
        ${murimAnyAuto() ? '<p class="muted small" style="margin:6px 0 0">Серверный автомат работает через service worker даже без открытой вкладки ReManga. Состояние и незавершённые действия сохраняются.</p>' : '<p class="muted small" style="margin:6px 0 0">Автомат выключен. Включи нужные режимы в «Рейды», «Катакомбы», «Лига/PvP» или «Автомат».</p>'}
        ${murimBusy ? '<div class="promo-result info" data-scroll-key="murim-busy">Выполняю…</div>' : ''}
      </section>
      ${murimSubView()}
      ${murimLogCard()}
    `;
  }

  function murimSubView() {
    if (!murim || !murim.profile) return `<section class="panel-card"><div class="empty">${murimProfileError
      ? `Профиль события не загрузился: ${escapeHtml(murimProfileError)}`
      : 'Загрузка данных эвента…'}</div>${murimProfileError ? '<button class="ghost" data-action="murim-refresh">Повторить загрузку</button>' : ''}</section>`;
    if (murimSubTab === 'raids') return murimRaidsView();
    if (murimSubTab === 'daily') return murimDailyView();
    if (murimSubTab === 'catacombs') return murimCatacombsView();
    if (murimSubTab === 'pvp') return murimPvpView();
    if (murimSubTab === 'squad') return murimSquadView();
    if (murimSubTab === 'enhance') return murimEnhanceView();
    if (murimSubTab === 'worker') return murimWorkerView();
    if (murimSubTab === 'dust') return murimDustView();
    return murimOverview();
  }

  // Ранги Мурим по ценности (для сортировки): S>A>B>C>D>E>F.
  const MURIM_RANK_ORDER = { rank_s: 7, rank_a: 6, rank_b: 5, rank_c: 4, rank_d: 3, rank_e: 2, rank_f: 1 };
  const murimRankVal = c => MURIM_RANK_ORDER[c && c.rank] || 0;

  // Загрузка каталога 3 паков (пул карт, которые могут выпасть). Кэшируем — пул статичен.
  async function loadMurimPools(force) {
    if (murimPools && !force) return murimPools;
    if (murimPoolsPromise) return murimPoolsPromise;
    murimPoolsLoading = true;
    murimPoolsError = '';
    murimPoolsPromise = (async () => {
      const res = {};
      const errors = [];
      await Promise.all(MURIM_PACKS.map(async pk => {
        try {
          const d = await murimApi(`decks/awakened/${pk.awId}/`, { base: '/api/v2/shop/' });
          res[pk.awId] = Array.isArray(d?.cards) ? d.cards : [];
        } catch (error) {
          res[pk.awId] = [];
          errors.push(`${pk.name}: ${error?.message || error}`);
        }
      }));
      murimPools = res;
      murimPoolsError = errors.join(' · ');
      return murimPools;
    })().finally(() => {
      murimPoolsLoading = false;
      murimPoolsPromise = null;
    });
    return murimPoolsPromise;
  }

  // Набор шаблонов (card_id), отмеченных под авто-распыл. Источник истины — настройки.
  function murimDustSet() { return new Set(state.settings.murimDustCardIds || []); }
  function saveMurimDustSet(set) {
    const arr = [...set];
    state.settings.murimDustCardIds = arr;                              // оптимистично
    send('rh_save_settings', { settings: { murimDustCardIds: arr, siteOrigin: location.origin } }).catch(showError);
  }
  // Жёсткая защита: карты отряда + 1 сильнейшая запасная НИКОГДА не распыляются (даже если шаблон отмечен).
  function murimHardProtect() {
    const cards = (murim && murim.cards) || [];
    const slot = new Set(((murim && murim.squad && murim.squad.slot_ids) || []).filter(Boolean));
    const spare = cards.filter(c => !slot.has(c.id) && c.is_awakened && !c.is_broken && c.skill)
      .sort((a, b) => (b.power || 0) - (a.power || 0))[0];
    const prot = new Set(slot);
    if (spare) prot.add(spare.id);
    for (const id of (state.settings.murimEnhanceProtectedIds || [])) prot.add(Number(id));
    return { prot, spareId: spare && spare.id };
  }
  // Имеющиеся карты, чьи шаблоны отмечены под распыл, минус защищённые (отряд/запас).
  function murimMatchingOwned() {
    const set = murimDustSet();
    const { prot } = murimHardProtect();
    return ((murim && murim.cards) || []).filter(c => set.has(c.card_id) && !prot.has(c.id));
  }

  // Каталог может содержать анимированные webm-обложки. Одновременный autoplay
  // десятков видео раздувал renderer до нескольких гигабайт и вешал вкладку.
  // В «Распыле» показываем только статичную картинку либо лёгкий placeholder.
  function murimDustCover(cover, rank) {
    const image = [cover?.low, cover?.mid, cover?.high]
      .filter(Boolean)
      .map(vpMedia)
      .find(url => !/\.webm($|\?)/i.test(url));
    if (image) {
      return `<img src="${escapeHtml(image)}" alt="" loading="lazy" decoding="async" fetchpriority="low" onerror="this.remove()">`;
    }
    const label = String(rank || '').replace(/^rank_/, '').toUpperCase() || '—';
    return `<span class="mdust-placeholder" aria-hidden="true">${escapeHtml(label)}</span>`;
  }

  function murimDustView() {
    if (!murimPools && !murimPoolsPromise) {
      loadMurimPools().then(() => {
        if (localTab === 'murim' && murimSubTab === 'dust') render(true);
      }).catch(error => {
        murimPoolsError = String(error?.message || error);
        if (localTab === 'murim' && murimSubTab === 'dust') render(true);
      });
    }
    const dustSet = murimDustSet();
    const auto = state.settings.murimAutoDust === true;
    const { spareId } = murimHardProtect();
    const cards = (murim && murim.cards) || [];
    const spareCard = spareId && cards.find(c => c.id === spareId);
    // Сколько копий каждого шаблона у меня есть (для бейджа «есть N»).
    const ownedCount = {};
    for (const c of cards) ownedCount[c.card_id] = (ownedCount[c.card_id] || 0) + 1;
    const matching = murimMatchingOwned();
    const matchDust = matching.reduce((s, c) => s + (c.dust_value || 0), 0);
    const rankName = r => (r || '').replace(/^rank_/, '').toUpperCase();

    const cell = c => {
      const on = dustSet.has(c.id);
      const cnt = ownedCount[c.id] || 0;
      return `<label class="mdust-card ${on ? 'sel' : ''}" title="Ранг ${rankName(c.rank)}${cnt ? ` · у тебя ${cnt} шт` : ''}${on ? ' · помечена под распыл' : ''}">
        <input type="checkbox" data-murim-dust-card="${c.id}" ${on ? 'checked' : ''}>
        <div class="mdust-thumb">${murimDustCover(c.cover, c.rank)}</div>
        <span class="mdust-rank rk-${rankName(c.rank).toLowerCase()}">${rankName(c.rank)}</span>
        ${cnt ? `<span class="mdust-have">×${cnt}</span>` : ''}
      </label>`;
    };
    const packBlock = pk => {
      const pool = (murimPools && murimPools[pk.awId]) || [];
      const sorted = pool.slice().sort((a, b) => murimRankVal(b) - murimRankVal(a) || (b.score || 0) - (a.score || 0));
      const visibleCount = Math.max(MURIM_DUST_PAGE_SIZE, Number(murimDustVisible[pk.awId]) || 0);
      const visible = sorted.slice(0, visibleCount);
      const remaining = Math.max(0, sorted.length - visible.length);
      const selInPack = sorted.filter(c => dustSet.has(c.id)).length;
      return `
        <div class="mpack">
          <div class="mpack-head">
            <b>${escapeHtml(pk.name)}</b>
            <span class="mpack-meta">${pool.length} карт${selInPack ? ` · отмечено ${selInPack}` : ''}</span>
          </div>
          <div class="mpack-actions">
            <button class="ghost tiny" data-murim-mark="low:${pk.awId}">Отметить F–E</button>
            <button class="ghost tiny" data-murim-mark="lowd:${pk.awId}">F–D</button>
            <button class="ghost tiny" data-murim-mark="none:${pk.awId}">Снять пак</button>
          </div>
          ${pool.length ? `<div class="mdust-grid">${visible.map(cell).join('')}</div>
            ${remaining ? `<button class="ghost" data-murim-dust-more="${pk.awId}" style="width:100%;margin-top:8px">Показать ещё ${Math.min(MURIM_DUST_PAGE_SIZE, remaining)} · осталось ${remaining}</button>` : ''}`
            : `<div class="empty small">${murimPoolsLoading || !murimPools ? 'Загрузка каталога пака…' : 'В паке нет доступных карт.'}</div>`}
        </div>`;
    };

    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Авто-распыл карт из паков</h3><p>Отметь карты из 3 паков — при получении они авто-распыляются в дуст. <b>Отряд и 1 запасная</b> никогда не распыляются.</p></div></div>
        <label class="check"><input type="checkbox" data-setting="murimAutoDust" ${auto ? 'checked' : ''}> ♻️ Авто-распыл при получении (проверяется раз в минуту, пока открыта вкладка ReManga)</label>
        ${spareCard ? `<p class="muted small" style="margin:6px 0 0">🔒 Запасная под защитой: ранг ${escapeHtml(rankName(spareCard.rank))}${spareCard.skill_star ? ' ★' + spareCard.skill_star : ''}, сила ${spareCard.power || 0}.</p>` : ''}
        <div class="action-row" style="margin-top:10px">
          <span class="muted small" style="align-self:center;margin-right:auto">Отмечено шаблонов: <b>${dustSet.size}</b></span>
          <button class="ghost" data-action="murim-dust-clearall" ${dustSet.size ? '' : 'disabled'} style="margin:0">Снять все отметки</button>
          <button class="danger" data-action="murim-dust-now" ${matching.length && !murimBusy ? '' : 'disabled'} style="margin:0">Распылить имеющиеся сейчас (${matching.length} → +${matchDust})</button>
        </div>
      </section>
      ${murimPoolsError ? `<div class="empty small" style="border:1px solid rgba(248,113,113,.35)">Не удалось загрузить часть каталога: ${escapeHtml(murimPoolsError)} <button class="ghost tiny" data-action="murim-dust-retry">Повторить</button></div>` : ''}
      <div data-scroll-key="murim-dust-catalog">
        ${MURIM_PACKS.map(packBlock).join('')}
      </div>`;
  }

  // Распыл конкретного набора inventory-id (с защитой). Возвращает {count, gained}.
  async function murimDustInventoryIds(ids) {
    if (!ids.length) return { count: 0, gained: 0 };
    const r = await murimApi('cards/dust/', { method: 'POST', body: { inventory_card_ids: ids }, base: '/api/v2/inventory/' });
    const gained = r && (r.dust_gained ?? r.reroll_dust_gained ?? r.dust ?? null);
    return { count: ids.length, gained };
  }
  // Ручная кнопка «Распылить имеющиеся сейчас» — с подтверждением.
  async function murimDoDustNow() {
    const cards = murimMatchingOwned();
    const ids = cards.map(c => c.id);
    if (!ids.length) return;
    if (!confirm(`Распылить сейчас ${ids.length} имеющихся карт (совпадают с отметками)? Действие НЕОБРАТИМО.`)) return;
    murimBusy = true; render(true);
    try {
      const { count, gained } = await murimDustInventoryIds(ids);
      murimLogMsg(`♻️ Распылено ${count} карт${gained != null ? ` → +${gained} дуста` : ''}.`);
    } catch (e) {
      murimLogMsg('Распыл: ' + (e.message || e));
    } finally {
      murimBusy = false;
      await loadMurim().catch(() => {});
      render(true);
    }
  }
  // Авто-распыл (из фарм-цикла): без подтверждения, тихо. Распыляет имеющиеся совпадения.
  async function murimAutoDustRun(silent = false) {
    if (state.settings.murimAutoDust !== true) return 0;
    const cards = murimMatchingOwned();
    const ids = cards.map(c => c.id);
    if (!ids.length) return 0;
    try {
      const { count, gained } = await murimDustInventoryIds(ids);
      if (!silent || count) murimLogMsg(`♻️ Авто-распыл: ${count} карт${gained != null ? ` → +${gained} дуста` : ''}.`);
      return count;
    } catch (e) { if (!silent) murimLogMsg('Авто-распыл: ' + (e.message || e)); return 0; }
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
          <label class="mswitch ${state.settings.murimDailyAuto === true ? 'on' : ''}">
            <input type="checkbox" data-murim-toggle="murimDailyAuto" ${state.settings.murimDailyAuto === true ? 'checked' : ''} style="display:none">
            <span class="mswitch-track"></span>
          <span>Авто-сбор дейликов и календаря <b>${state.settings.murimDailyAuto === true ? 'ВКЛ' : 'ВЫКЛ'}</b> — календарь проверяется с 02:00 МСК каждые 3 минуты до получения награды; рейды и отряд не запускаются</span>
          </label>
          <button data-action="murim-read" ${murimBusy ? 'disabled' : ''}>📖 Читать главы</button>
          <button class="primary" data-action="murim-daily" ${murimBusy ? 'disabled' : ''}>Забрать награды</button>
        </div>
        <div class="mlist" data-scroll-key="murim-daily">${rows}</div>
      </section>`;
  }

  function murimCatacombsView() {
    const snapshot = murimWorker?.snapshot?.catacombs;
    const scrolls = Array.isArray(snapshot?.scrolls) ? snapshot.scrolls : [];
    const scrollText = scrolls.length
      ? scrolls.map(item => `${escapeHtml(item.kind || 'scroll')}: ${Number(item.quantity || 0)}`).join(' · ')
      : 'данные появятся после проверки API';
    const policy = state.settings.murimCatacombMiniGamePolicy || 'pause';
    const stars = Number(state.settings.murimCatacombStars || 1);
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Катакомбы</h3><p>Исполнитель проверяет доступные ярусы и ресурсы перед каждым погружением. При обрыве сверяет незавершённую попытку и историю.</p></div>
          <button class="primary" data-action="murim-catacombs-now" ${murimBusy ? 'disabled' : ''} style="margin:0">Пройти сейчас</button></div>
        <label class="mswitch ${state.settings.murimCatacombsAuto === true ? 'on' : ''}">
          <input type="checkbox" data-murim-toggle="murimCatacombsAuto" ${state.settings.murimCatacombsAuto === true ? 'checked' : ''} style="display:none">
          <span class="mswitch-track"></span><span>Авто-катакомбы <b>${state.settings.murimCatacombsAuto === true ? 'ВКЛ' : 'ВЫКЛ'}</b></span>
        </label>
        <div class="mmode"><span>Сложность:</span><select data-murim-worker-setting="murimCatacombStars">
          ${[1, 2, 3, 4, 5].map(value => `<option value="${value}" ${stars === value ? 'selected' : ''}>${value} ★</option>`).join('')}
        </select></div>
        <div class="mmode"><span>Мини-игра:</span><select data-murim-worker-setting="murimCatacombMiniGamePolicy">
          <option value="pause" ${policy === 'pause' ? 'selected' : ''}>Пауза для ручного решения (безопасно)</option>
          <option value="resolve-win" ${policy === 'resolve-win' ? 'selected' : ''}>Автоматически завершать победой</option>
          <option value="resolve-loss" ${policy === 'resolve-loss' ? 'selected' : ''}>Завершать поражением</option>
        </select></div>
        <p class="muted small">Статус: ${snapshot ? (snapshot.unlocked === false ? 'закрыто' : 'доступно') : 'не проверено'}${snapshot?.pendingMiniGame ? ' · ожидается мини-игра' : ''}. Свитки: ${scrollText}.</p>
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Расходники</h3><p>По умолчанию не расходуются. Включаются отдельно и применяются только после проверки количества и состояния карт.</p></div></div>
        <label class="mswitch ${state.settings.murimPotionsAuto === true ? 'on' : ''}">
          <input type="checkbox" data-murim-toggle="murimPotionsAuto" ${state.settings.murimPotionsAuto === true ? 'checked' : ''} style="display:none">
          <span class="mswitch-track"></span><span>Авто-зелья <b>${state.settings.murimPotionsAuto === true ? 'ВКЛ' : 'ВЫКЛ'}</b> — только когда энергия ниже максимума</span>
        </label>
        <label class="mswitch ${state.settings.murimScrollsAuto === true ? 'on' : ''}">
          <input type="checkbox" data-murim-toggle="murimScrollsAuto" ${state.settings.murimScrollsAuto === true ? 'checked' : ''} style="display:none">
          <span class="mswitch-track"></span><span>Авто-свитки <b>${state.settings.murimScrollsAuto === true ? 'ВКЛ' : 'ВЫКЛ'}</b> — воскрешение/усиление лучших подходящих карт</span>
        </label>
      </section>`;
  }

  function murimWorkerView() {
    const worker = murimWorker || {};
    const metrics = worker.metrics || {};
    const statusLabels = { idle: 'готов', running: 'работает', paused: 'пауза', stopping: 'останавливается', error: 'ошибка', 'auth-required': 'нужен вход' };
    const rows = (worker.journal || []).slice(0, 40).map(entry => `
      <div class="mlog-row"><span>${escapeHtml(entry.message || '')}</span><small>${escapeHtml(formatLikeTime(entry.time || Date.now()))}</small></div>`).join('');
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Серверный автомат · ${escapeHtml(statusLabels[worker.status] || worker.status || 'не загружен')}</h3><p>Работает в service worker, хранит checkpoint перед изменением аккаунта и продолжает после перезапуска.</p></div></div>
        <div class="mstats">
          ${murimStatBox('Циклы', metrics.cycles || 0)}
          ${murimStatBox('PvE победы', metrics.raidsWon || 0, `поражения ${metrics.raidsLost || 0}`)}
          ${murimStatBox('Очки', metrics.pointsEarned || 0)}
          ${murimStatBox('Дейлики', metrics.dailyClaimed || 0)}
          ${murimStatBox('Календарь даров', metrics.giftCalendarClaimed || 0)}
          ${murimStatBox('Катакомбы', metrics.catacombRuns || 0)}
          ${murimStatBox('Восстановлено', metrics.reconciledActions || 0, 'после обрывов')}
        </div>
        ${worker.pauseReason ? `<div class="promo-result info">${escapeHtml(worker.pauseReason)}</div>` : ''}
        ${worker.lastError ? `<div class="promo-result err">${escapeHtml(worker.lastError)}</div>` : ''}
        <div class="action-row">
          <button class="primary" data-action="murim-server-run" ${murimBusy ? 'disabled' : ''}>Запустить полный цикл</button>
          <button data-action="murim-server-smoke" ${murimBusy ? 'disabled' : ''}>Проверить API</button>
          <button class="danger" data-action="murim-server-stop">Стоп</button>
        </div>
        <div class="action-row">
          <button class="ghost" data-action="murim-server-export">Скачать настройки</button>
          <label class="ghost" style="display:inline-flex;align-items:center;cursor:pointer">Восстановить настройки<input type="file" accept="application/json" data-murim-import hidden></label>
        </div>
      </section>
      <section class="panel-card"><div class="section-head"><div><h3>Журнал worker</h3><p>Последние подтверждённые действия и причины остановки.</p></div></div>
        <div class="mlist" data-scroll-key="murim-worker-log">${rows || '<div class="empty">Журнал пуст.</div>'}</div>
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
  function murimSmartSquad(cards) {
    return globalThis.SailorMurimSkills?.arrangeSquad(cards || []) || [];
  }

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
      return `<div class="mslot filled">
          ${vpCover(c.cover)}
          <div class="mslot-strip"></div>
          ${c.skill_star ? `<span class="mslot-star">★${c.skill_star}</span>` : ''}
          ${c.enhancement ? `<span class="mslot-enh">+${c.enhancement}</span>` : ''}
          <span class="mslot-rank">${escapeHtml(murimRank(c))}</span>
          <span class="mslot-power">🔥${c.power || 0}</span>
        </div>`;
    }).join('');
    const smart = murimSmartSquad(all);
    const smartIds = smart.map(card => card.id);
    const bestPower = smart.reduce((sum, card) => sum + Number(card.power || 0), 0);
    const optimal = smartIds.length === 5 && smartIds.every((id, index) => String(slotIds[index] || '') === String(id));
    const skills = globalThis.SailorMurimSkills;
    const skillRows = (skills?.SKILL_TABLE || []).map(definition => {
      const owned = all.filter(card => skills.skillCode(card) === definition.code);
      const bestOwned = owned.sort((a, b) => skills.skillPriority(b) - skills.skillPriority(a) || skills.cardPower(b) - skills.cardPower(a))[0];
      const ownedInfo = bestOwned
        ? `ваша ★${skills.skillStar(bestOwned)}: ${skills.skillTier(skills.skillPriority(bestOwned))} ${skills.skillPriority(bestOwned)}`
        : 'пока нет';
      return `<div class="mrow" title="${escapeHtml(definition.note)}">
        <span class="mrow-name">#${definition.rank} · ${escapeHtml(definition.name)} · ${escapeHtml(definition.role)}</span>
        <span class="mrow-meta">★1 ${definition.scores[0]} → ★5 ${definition.scores[4]} · ${ownedInfo}</span>
        <span class="mrow-tag">${owned.length ? `${owned.length} карт` : 'нет'}</span>
      </div>`;
    }).join('');
    const plannedSkills = smart.map((card, index) => {
      const info = skills?.explainCard(card);
      return info ? `${index + 1}: ${info.name} ★${info.star} (${info.tier}${info.priority})` : `${index + 1}: навык`;
    }).join(' · ');
    const cardRows = all.slice(0, 40).map(c => {
      const on = inSquad.has(c.id);
      return `<div class="mrow ${on ? 'ok' : ''}"><span class="mrow-name">${on ? '✓ ' : ''}Ранг ${escapeHtml(murimRank(c))}${c.skill_star ? ' · ★' + c.skill_star : ''}${c.is_awakened ? '' : ' · не пробужд.'}</span><span class="mrow-meta">🔥${c.power || 0}</span><span class="mrow-tag">${on ? 'в отряде' : ''}</span></div>`;
    }).join('');
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Отряд · сила ${sq.squad_power || 0}${optimal ? ' · умно собран ✓' : ` · умный вариант ${bestPower}`}</h3><p>Сборщик сравнивает силу, звезду и тип навыка. Он не теряет больше 5% чистой силы, штрафует дубли навыков, ищет контроль/выживание и учитывает первый ход слотов.</p></div>
          <button class="primary" data-action="murim-squad" ${murimBusy ? 'disabled' : ''} style="margin:0">Умно собрать отряд</button></div>
        <div class="mslots">${slots}</div>
        <p class="muted small" style="margin:8px 0 0">Слоты 1–2 — живучий фронт. Навыки слотов 1/4, 2/5 и 3 первый раз работают на ходах 1, 2 и 3; затем — раз в три хода. План: ${escapeHtml(plannedSkills)}.</p>
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Таблица важности звёздных навыков</h3><p>Оценка 0–100 внутри каждой звезды: S ≥ 90, A ≥ 80, B ≥ 70, C ≥ 60. Наведи на строку — увидишь причину.</p></div></div>
        <div class="mlist" data-scroll-key="murim-skill-priority">${skillRows}</div>
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Мои карты (${all.length})</h3><p>Сильнейшие сверху; «✓ в отряде» — что сейчас надето.</p></div></div>
        <div class="mlist" data-scroll-key="murim-cards-list">${cardRows}</div>
      </section>`;
  }

  function murimEnhanceView() {
    const cards = ((murim && murim.cards) || [])
      .filter(card => card.is_awakened && !card.is_broken && Number(card.next_enhance_chance) > 0)
      .sort((a, b) => Number(b.power || 0) - Number(a.power || 0));
    const guaranteed = cards.filter(card => Number(card.next_enhance_chance) >= 100);
    const protectedIds = new Set((state.settings.murimEnhanceProtectedIds || []).map(Number));
    const metrics = murimWorker?.metrics || {};
    const rows = cards.slice(0, 40).map(card => {
      const chance = Number(card.next_enhance_chance || 0);
      const strict = chance >= 100;
      return `<div class="mrow ${strict ? 'ok' : ''}">
        <span class="mrow-name">${protectedIds.has(Number(card.id)) ? '🔒 ' : ''}Ранг ${escapeHtml(murimRank(card))} · +${Number(card.enhancement || 0)} · 🔥${Number(card.power || 0)}</span>
        <span class="mrow-meta">шанс ${chance}% · цена ${Number(card.next_enhance_cost || 0)} серебра</span>
        <button class="${strict ? 'primary' : 'danger'} tiny" data-murim-enhance="${card.id}" data-min-chance="${strict ? 100 : 95}" ${murimBusy || chance < 95 ? 'disabled' : ''}>${strict ? 'Заточить 100%' : 'Попытка 95%'}</button>
      </div>`;
    }).join('');
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Безопасная заточка карт</h3><p>Перед POST worker заново читает карту и проверяет шанс. Строгий режим 100% не отправляет запрос, если сервер показывает меньше 100%.</p></div></div>
        <div class="mstats">
          ${murimStatBox('Доступно 100%', guaranteed.length)}
          ${murimStatBox('Попытки', metrics.enhanceAttempts || 0)}
          ${murimStatBox('Успешно', metrics.enhanceSuccesses || 0)}
          ${murimStatBox('Поломки', metrics.enhanceBreaks || 0)}
        </div>
        <div class="promo-result ${guaranteed.length ? 'ok' : 'info'}">Сейчас сервер даёт максимум 95%. Подменить это значение клиент не может. Попытка 95% доступна отдельно и требует подтверждения.</div>
        <p class="muted small">Заточка никогда не вызывает endpoints удаления или распыла. Выбранная карта добавляется в постоянную защиту авто-распыла до отправки запроса.</p>
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Пробуждённые карты (${cards.length})</h3><p>Сильнейшие сверху. Для риска 95% используется только один запрос — без автоматических повторов.</p></div></div>
        <div class="mlist" data-scroll-key="murim-enhance-list">${rows || '<div class="empty">Нет доступных карт.</div>'}</div>
      </section>`;
  }

  function murimLogCard() {
    if (state.settings?.hideMurimLog) return '';
    if (!murimLog.length) return '';
    const rows = murimLog.map(e => `<div class="mlog-row"><span>${escapeHtml(e.msg)}</span><small>${escapeHtml(formatLikeTime(e.t))}</small></div>`).join('');
    return `<section class="panel-card"><div class="section-head"><div><h3>Журнал</h3><p>Последние действия эвента.</p></div><button class="ghost" data-action="murim-clear-log" style="margin:0">Очистить</button></div><div class="mlist" data-scroll-key="murim-log">${rows}</div></section>`;
  }

  function battlepassTab() {
    const subs = [['overview', 'Обзор'], ['tasks', 'Задачи'], ['rewards', 'Награды']];
    return `
      <div class="sub-tabs" data-bp-tabs hidden style="display:none">
        ${subs.map(([k, l]) => `<button class="sub-tab ${bpSubTab === k ? 'active' : ''}" data-bp-sub="${k}">${escapeHtml(l)}</button>`).join('')}
      </div>
      ${bpIdentityError ? `<div class="bp-identity-error" role="status"><strong>Не удалось загрузить Battlepass</strong><p>Не удалось проверить текущий аккаунт. ${escapeHtml(bpIdentityError)}</p><button type="button" data-action="bp-retry-identity">Повторить загрузку</button></div>` : inventoryIdentityPending ? '<div class="empty">Проверяю текущий аккаунт…</div>' : '<div class="bp-host-slot"></div>'}
    `;
  }

  function syncBattlepassSubtabsVisibility(unavailable) {
    const registered = !unavailable && !inventoryIdentityPending && !bpIdentityError
      && bpHostEl?.dataset.registration === 'false';
    const strip = shadow?.querySelector('[data-bp-tabs]');
    if (strip) {
      strip.hidden = !registered;
      if (registered) strip.style.removeProperty('display');
      else strip.style.setProperty('display','none','important');
    }
    for (const button of shadow?.querySelectorAll('[data-bp-sub]') || []) {
      button.hidden = !registered;
      if (registered) button.style.removeProperty('display');
      else button.style.setProperty('display','none','important');
    }
  }

  function battlepassHostIsUnavailable() {
    return bpHostEl?.dataset.battlepassUnavailable === 'true'
      || Boolean(bpHostEl?.querySelector('[data-battlepass-unavailable]'));
  }

  // Монтирует встроенный battlepass-контент (из ui.js) в контейнер внутри shadow-панели.
  async function mountBattlepass() {
    if (!bpHostEl) return;
    const samePage=bpMountedSubTab===bpSubTab&&bpHostEl.dataset.page;
    if(samePage&&(bpMountPending||bpSubTab==='tasks'||Date.now()-bpMountedAt<30000))return;
    bpMountPending=true;
    const renderGeneration = ++bpRenderGeneration;
    // Give every sub-tab render its own host. A slow request from the previous
    // tab must never be able to paint over the currently selected page.
    const previousHost = bpHostEl;
    const nextHost = document.createElement('div');
    nextHost.className = 'bp-host smbp-body';
    if(previousHost.parentNode){if(!samePage)previousHost.replaceWith(nextHost);}
    else shadow?.querySelector('.bp-host-slot')?.appendChild(nextHost);
    bpHostEl = nextHost;
    bpMountedSubTab=bpSubTab;
    bpHostObserver?.disconnect();
    if (bpHostObserver) {
      bpHostObserver.observe(bpHostEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-battlepass-unavailable','data-registration'] });
    }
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
      rewards: SMBP.renderRewardsPage
    }[bpSubTab] || SMBP.renderTasksPage;
    // The host is reused between sub-tabs. A loading class from Tasks/Rewards
    // must not hide the next page (especially Overview) after its DOM is rebuilt.
    bpHostEl.classList.remove('smbp-loading-shell');
    bpHostEl.innerHTML = '<div class="empty">Загрузка battlepass…</div>';
    try {
      bpHostEl.innerHTML = '';
      await fn(bpHostEl);
      if (renderGeneration !== bpRenderGeneration) return;
      bpMountedAt=Date.now();
      const unavailable = battlepassHostIsUnavailable();
      syncBattlepassSubtabsVisibility(unavailable);
      if (unavailable && (bpSubTab === 'tasks' || bpSubTab === 'rewards')) {
        bpSubTab = 'overview';
        if (shadow) {
          for (const button of shadow.querySelectorAll('[data-bp-sub]')) {
            button.classList.toggle('active', button.dataset.bpSub === 'overview');
          }
        }
        await SMBP.renderOverviewPage(bpHostEl);
        syncBattlepassSubtabsVisibility(true);
      }
    } catch (error) {
      if (renderGeneration !== bpRenderGeneration) return;
      syncBattlepassSubtabsVisibility(false);
      bpHostEl.innerHTML = `<div class="empty">Не удалось загрузить battlepass: ${escapeHtml(String(error?.message || error))}</div>`;
    }finally{if(renderGeneration===bpRenderGeneration){bpMountPending=false;if(samePage)shadow?.querySelector('.bp-host-slot')?.replaceChildren(nextHost);}}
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
    // Инвентарь вынесен в отдельную вкладку «Инвентарь» (боковое меню). Здесь — только фоновый фарм.
    return cardsFarmTab();
  }

  function cardsFarmTab() {
    const settings = state.settings;
    const stats = state.stats || {};
    const log = Array.isArray(stats.cardDropLog) ? stats.cardDropLog.slice().reverse() : []; // свежие сверху
    const running = state.running && state.running.type === 'cards' ? state.running : null;
    const now = Date.now();
    const sameDay = t => { const d = new Date(Number(t) || 0); const n = new Date(now); return d.toDateString() === n.toDateString(); };
    const todayCount = log.filter(d => sameDay(d.time)).length;
    const lastTime = log[0]?.time;

    const header = `<div class="cards-stat-row">
      ${statBox('Найдено карт', stats.newCardsFound || 0, 'за всё время')}
      ${statBox('Сегодня', String(todayCount), 'на сайте до 10/сут')}
      ${statBox('Прочитано глав', stats.chaptersRead || 0, 'за сессию')}
    </div>`;

    const runRow = running
      ? `<div class="cards-run">⛏ Фарм идёт: <b>${running.done || 0}${running.total ? '/' + running.total : ''}</b>${running.untilCard ? ' до карты' : ''}${running.current ? ` · ${escapeHtml(String(running.current).slice(0, 46))}` : ''}</div>`
      : '';

    const farmPanel = `<section class="panel-card accent">
      <div class="section-head"><div><h3>⛏ Фарм карточек</h3><p>Быстрое API-чтение (как в норме): читает главы до лимита, не тормозя на дропах — все выпавшие карты копятся в галерею ниже.</p></div></div>
      ${numberInput('farmMaxChapters', 'Лимит глав за фарм', settings.farmMaxChapters, 1)}
      ${runRow}
      <div class="action-row">
        <button class="primary" data-action="farm" ${running ? 'disabled' : ''}>▶ Запустить</button>
        <button data-action="farm-until-card" ${running ? 'disabled' : ''}>🎯 До карты</button>
        <button data-action="scan-inventory" ${running ? 'disabled' : ''}>🔄 Проверить</button>
        <button class="danger" data-action="stop" ${running ? '' : 'disabled'}>■ Стоп</button>
      </div>
      <div class="cards-hint">Управление и прокачка карт — во вкладке <button class="link-inline" data-tab="inventory">Инвентарь</button>.</div>
    </section>`;

    const gallery = state.settings.hideCardDrops ? '' : `<section class="panel-card">
      <div class="section-head"><div>
        <h3>Дропы карт${log.length ? ` · ${log.length}` : ''}</h3>
        <p>${log.length ? `Свежие сверху${lastTime ? ` · последняя ${escapeHtml(formatTime(lastTime) || '')}` : ''}. Наведи — время дропа.` : 'Пока пусто — запусти фарм, найденные карты появятся здесь.'}</p>
      </div></div>
      ${log.length
        ? `<div class="inv-card-grid card-drops" data-scroll-key="card-drops">${log.slice(0, 60).map(cardDropTile).join('')}</div>`
        : '<div class="empty">Новых карт пока не найдено.</div>'}
    </section>`;

    return header + farmPanel + gallery;
  }

  // Плитка дропа карты — переиспользует стили карт из «Инвентаря» (ранг-цвета, обложка, webm).
  function cardDropTile(c) {
    const rank = String(c.rank || '').toLowerCase();
    const src = mediaUrl(c.image || '');
    const cover = src
      ? (/\.webm(\?|$)/i.test(src) ? `<video src="${escapeAttr(src)}" autoplay loop muted playsinline></video>` : `<img src="${escapeAttr(src)}" alt="" loading="lazy">`)
      : '<div class="drop-empty">?</div>';
    const t = formatTime(c.time) || '';
    return `<div class="inv-card" title="${escapeAttr((c.name || '') + (t ? ' · ' + t : ''))}">
      <div class="inv-card-cover">
        ${cover}
        ${c.rank ? `<span class="inv-card-rank r-${escapeAttr(rank)}">${escapeHtml(c.rank)}</span>` : ''}
        ${t ? `<span class="card-drop-time">${escapeHtml(t)}</span>` : ''}
      </div>
      <b>${escapeHtml(c.name || 'Карта')}</b>
      <span>${escapeHtml(c.title || '—')}</span>
    </div>`;
  }

  function cardsInventoryTab() {
    const inv = Number(state.cardInventory?.userId || 0) === Number(myUserId || 0) && myUserId ? state.cardInventory : null;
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

  // ==================== Вкладка «Инвентарь» ====================
  const INV_RANK_ORDER = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'RE', 'EV'];
  const INV_SORTS = [['rank', 'Ранг: от высшего'], ['rank-asc', 'Ранг: от низшего'], ['title', 'Тайтл: А–Я'], ['name', 'Персонаж: А–Я'], ['dups', 'Количество копий'], ['score', 'Сила: по убыванию']];
  // 3 способа прокачки (подтверждено живьём). type → {кол-во, лейбл, короткое описание}.
  const INV_METHODS = {
    regular:   { type: 1, need: 2, label: 'Обычный',     desc: 'карта того же тайтла рангом выше' },
    exclusive: { type: 2, need: 3, label: 'Эксклюзивный', desc: 'рангом выше из одного из этих тайтлов' },
    random:    { type: 3, need: 3, label: 'Рандомный',   desc: 'рангом выше из любого тайтла' }
  };
  // Прокачиваются только F–B. A/S/RE/EV — топовые/событийные, при выборе способа отсеиваются.
  const INV_UP_RANKS = ['F', 'E', 'D', 'C', 'B'];
  // Тексты подсказок (значок ⓘ) — как на сайте.
  const INV_METHOD_INFO = {
    regular:   'Вы получите карту рангом выше из того же тайтла.',
    exclusive: 'Вы получите карту рангом выше одного из тайтлов, карты которых апгрейдите.',
    random:    'Вы получите карту рангом выше из любого тайтла.'
  };
  function invRankWeight(r) { const i = INV_RANK_ORDER.indexOf(String(r || '').toUpperCase()); return i < 0 ? 99 : i; }
  // Ранг на 1 выше (F→E→…→B→A). Для отображения рамки-результата.
  function invNextRank(rank) { return INV_RANK_ORDER[invRankWeight(rank) + 1] || null; }
  function invInfoIcon(method) { return `<span class="inv-info" data-tip="${escapeAttr(INV_METHOD_INFO[method] || '')}" tabindex="0" role="img" aria-label="Инфо">i</span>`; }
  // Прокачиваемые ранги (F–B), реально присутствующие в инвентаре.
  function invEligibleRanksPresent() {
    const set = new Set((cardInv?.cards || []).filter(c => c.isUpgradable).map(c => c.rank));
    return INV_UP_RANKS.filter(r => set.has(r));
  }
  // Записи (id + инфо карты) свободных прокачиваемых копий ранга — для превью «Эксклюзивного/Рандомного».
  function invRankPoolEntries(rank) {
    const out = [];
    for (const c of (cardInv?.cards || [])) {
      if (c.rank !== rank || !c.isUpgradable || c.favorite) continue;
      for (const id of c.itemIds) out.push({ id, cardId: c.cardId, image: c.image, name: c.name, title: c.title });
    }
    return out;
  }
  // «Одинаковые»: по тайтлам ранга — свободные копии, разбитые на пары (⬛+⬛). Остаток (нечёт) — leftover.
  function invSameGroups(rank) {
    return ReMangaInventoryView.upgradeGroups(cardInv?.cards, rank);
  }

  // Полный v3-скан инвентаря (группировка сервером по card_id → дубли одной карты в одном узле).
  async function scanInventoryCards(passive = false) {
    if (cardInvLoading) return;
    cardInvLoading = true; invMsg = null; captureScroll(); render(true, passive);
    try {
      const uid = await getMyUserId();
      if (!uid) throw new Error('не удалось определить аккаунт');
      const cards = [];
      const groups=await ReMangaReadCache.pages(async page=>{
        const r=await rhApi(`/api/v3/inventory/items/cards/${uid}/?count=50&ordering=rank&group_by=card_id&page=${page}`);
        if(!r.ok){const error=Error(apiErrText(r.data,r.status));error.status=r.status;throw error;}return r.data;
      },{limit:120,key:g=>g.card?.id});
        for (const g of groups) {
          const card = g.card || {};
          const copies = Array.isArray(g.cards) ? g.cards : [];
          const cover = card.cover?.high || card.cover?.mid || card.cover?.low || '';
          const itemIds = copies.filter(c => c && !c.is_awakened).map(c => Number(c.id)).filter(Boolean);
          const awakened = copies.filter(c => c && c.is_awakened).length;
          // Лучшая пробуждённая копия (для боевых статов в превью): наибольшая звёздность/усиление.
          const awkCopy = copies.filter(c => c && c.is_awakened)
            .sort((a, b) => (b.potential || 0) - (a.potential || 0) || (b.enhancement || 0) - (a.enhancement || 0))[0] || null;
          cards.push({
            cardId: Number(card.id || 0),
            rank: String(card.rank || '').replace(/^rank_/i, '').toUpperCase(),
            title: String(card.title?.rus_name || card.title?.main_name || card.title?.name || card.title?.dir || ''),
            titleId: Number(card.title?.id || 0),
            titleDir: String(card.title?.dir || ''),
            authorId: Number(card.author?.id || 0),
            name: String(card.character?.name || card.name || `Карта #${card.id || '?'}`),
            image: mediaUrl(cover),
            animated: /\.webm(\?|$)/i.test(cover),
            isUpgradable: !!card.is_upgradable,
            score: Number(card.score || 0),
            favorite: !!g.is_favorite,
            count: Number(g.stack_count || copies.length || 1),
            itemIds,
            awakened,
            // Доп. поля для превью карты (клик по плитке)
            description: String(card.description || ''),
            author: String(card.author?.username || ''),
            owners: Number(card.count_owners || 0),
            wishes: Number(card.count_wishes || 0),
            exchange: Number(card.count_ready_to_exchange || 0),
            issued: Number(card.count_issued || 0),
            battle: awkCopy ? {
              potential: Number(awkCopy.potential || 0),
              atk: awkCopy.atk, defense: awkCopy.defense, hp: awkCopy.hp,
              enhancement: Number(awkCopy.enhancement || 0),
              skillName: String(awkCopy.skill?.name || ''),
              skillDesc: String(awkCopy.skill?.description || ''),
              skillStar: Number(awkCopy.skill_star || awkCopy.potential || 0)
            } : null
          });
        }
      const snapshot = { checkedAt: Date.now(), userId: uid, totalCards: cards.reduce((s, c) => s + c.count, 0), cards };
      if (Number(await getMyUserId(true)) !== Number(uid)) {
        cardInv = null;
        throw new Error('Аккаунт сменился во время сканирования. Результат отброшен; запусти сканирование снова.');
      }
      cardInv=snapshot;await inventoryViewCache?.write(uid,'cards',snapshot);
    } catch (e) {
      invMsg = { ok: false, msg: 'Скан не удался: ' + (e.message || e) };
    } finally {
      cardInvLoading = false; render(true, true);
    }
  }

  // Ранги, реально присутствующие в инвентаре (для чипов-фильтра).
  function invRanksPresent() {
    const set = new Set((cardInv?.cards || []).map(c => c.rank).filter(Boolean));
    return INV_RANK_ORDER.filter(r => set.has(r));
  }
  // Карты под текущий фильтр ранга + сортировка.
  // Полностью пробуждённая карта = все копии пробуждены (нет свободных для мержа).
  function invIsFullyAwakened(c) { return ReMangaInventoryView.fullyAwakened(c); }
  function invVisibleCards() {
    return ReMangaInventoryView.filterCards(cardInv?.cards, { rank: invBrowseRank, sort: invSort,
      query: invQuery, title: invTitle, hideAwakened: invHideAwakened, hideEV: invHideEV, hideRE: invHideRE });
  }
  // Прокачиваемые item id ранга (без пробуждённых, без избранного, только is_upgradable) — пул для Экскл./Рандом.
  function invRankPool(rank) {
    const ids = [];
    for (const c of (cardInv?.cards || [])) {
      if (c.rank !== rank || !c.isUpgradable || c.favorite) continue;
      for (const id of c.itemIds) ids.push(id);
    }
    return ids;
  }
  // Группы «тайтл+ранг» с ≥2 прокачиваемыми копиями — для «Обычного» (2 карты одного тайтла).
  function invDupTitleGroups(rank) {
    const map = new Map();
    for (const c of (cardInv?.cards || [])) {
      if (c.rank !== rank || !c.isUpgradable || c.favorite || !c.titleId) continue;
      const key = c.titleId;
      if (!map.has(key)) map.set(key, { titleId: c.titleId, title: c.title || `#${c.titleId}`, rank, image: c.image, ids: [] });
      const gr = map.get(key);
      for (const id of c.itemIds) gr.ids.push(id);
      if (!gr.image && c.image) gr.image = c.image;
    }
    return [...map.values()].filter(g => g.ids.length >= 2).sort((a, b) => b.ids.length - a.ids.length);
  }
  // Сколько тайтлов ранга имеют ≥2 копий, но <2 свободных (заблокированы пробуждением) — для подсказки.
  function invBlockedDupTitles(rank) {
    const total = {}, free = {};
    for (const c of (cardInv?.cards || [])) {
      if (c.rank !== rank || !c.isUpgradable || !c.titleId) continue;
      total[c.titleId] = (total[c.titleId] || 0) + c.count;
      free[c.titleId] = (free[c.titleId] || 0) + c.itemIds.length;
    }
    return Object.keys(total).filter(t => total[t] >= 2 && (free[t] || 0) < 2).length;
  }
  // Локально убрать израсходованные копии (после прокачки) без полного пере-скана.
  function invConsume(usedIds) {
    if (!cardInv) return;
    inventoryViewCache?.remove(cardInv.userId,'cards').catch(()=>{});
    cardInv.checkedAt=0;
    const used = new Set(usedIds.map(Number));
    for (const c of cardInv.cards) {
      const before = c.itemIds.length;
      c.itemIds = c.itemIds.filter(id => !used.has(id));
      c.count -= (before - c.itemIds.length);
    }
    cardInv.cards = cardInv.cards.filter(c => c.count > 0 || c.awakened > 0);
    cardInv.totalCards = cardInv.cards.reduce((s, c) => s + Math.max(0, c.count), 0);
  }

  async function invUpgrade(method, rank, explicitIds, options = {}) {
    const m = INV_METHODS[method];
    if (!m || invBusy || invCraftQueue) return;
    let ids = Array.isArray(explicitIds) ? explicitIds.map(Number).filter(Boolean) : null;
    if (!ids) {
      if (m.type === 1) {
        const g = invDupTitleGroups(rank)[0];
        if (!g) { invMsg = { ok: false, msg: 'Нет пары одного тайтла для «Обычного» в этом ранге.' }; render(true); return; }
        ids = g.ids.slice(0, 2);
      } else {
        const pool = invRankPool(rank);
        if (pool.length < 3) { invMsg = { ok: false, msg: `Нужно ≥3 прокачиваемых карт ранга ${rank} (есть ${pool.length}).` }; render(true); return; }
        ids = pool.slice(0, 3);
      }
    }
    if (ids.length !== m.need) { invMsg = { ok: false, msg: `Для «${m.label}» нужно ровно ${m.need} карт(ы).` }; render(true); return; }
    const selection = { accountId: Number(cardInv?.userId || 0), rank,
      titleIds: [...new Set((cardInv?.cards || []).filter(card => card.itemIds.some(id => ids.includes(Number(id)))).map(card => card.titleId))] };
    if (!selection.accountId) { invMsg = { ok: false, msg: 'Аккаунт не подтверждён. Обнови инвентарь.' }; render(true); return; }
    const request = { method, rank, ids, selection };
    // An explicit pair in «Одинаковые» is a deliberate one-click upgrade.
    // Other methods and bulk recipes retain their existing confirmation.
    if (options.immediate === true && method === 'regular' && Array.isArray(explicitIds)) return invRunUpgrade(request);
    invConfirm = request; captureScroll(); render(true);
  }

  // One request for an explicitly clicked pair or a confirmed recipe.
  async function invRunUpgrade(c = invConfirm) {
    invConfirm = null;
    if (!c || invBusy || invCraftQueue) { render(true); return; }
    const m = INV_METHODS[c.method];
    if (!m) { render(true); return; }
    const owner = Number(c.selection?.accountId || cardInv?.userId || 0);
    const authScope = globalThis.ReMangaApi?.documentToken?.();
    invBusy = `${c.method}:${c.rank}:${c.ids.join(',')}`; invMsg = null; invResultCard = null; captureScroll(); render(true);
    try {
      const st = await send('rh_merge_cards', { itemIds: c.ids, type: m.type, selection: c.selection });
      if (Number(cardInv?.userId || 0) !== owner || authScope !== globalThis.ReMangaApi?.documentToken?.()) return;
      const nc = st?.stats?.lastMergeCard;
      if (!nc?.cardId || Number(nc.accountId) !== owner || Number(nc.mergeType) !== m.type
        || !Array.isArray(nc.consumedItemIds) || nc.consumedItemIds.length !== c.ids.length
        || !c.ids.every(id => nc.consumedItemIds.includes(id))) {
        throw new Error('Сервер не подтвердил новую карту для выбранной пары. Обнови инвентарь; повтор автоматически не отправлен.');
      }
      invConsume(c.ids);
      if (nc && nc.cardId && cardInv) {
        // добавляем полученную карту в инвентарь (для сетки); itemIds пуст → в мержах не участвует до пере-скана
        const existing = (cardInv.cards || []).find(x => x.cardId === nc.cardId);
        if (existing) existing.count += 1;
        else (cardInv.cards ||= []).push({ ...nc, count: 1, itemIds: [], awakened: 0, favorite: false, isUpgradable: false, battle: null });
        cardInv.totalCards = (cardInv.cards || []).reduce((s, x) => s + Math.max(0, x.count), 0);
      }
      invResultCard = { ...nc, count: cardInv?.cards?.find(card => card.cardId === nc.cardId)?.count || 1 };
      invCardList = null; invMsg = null;
    } catch (e) {
      invMsg = { ok: false, msg: 'Не удалось подтвердить апгрейд: ' + (e.message || e) };
    } finally {
      invBusy = '';
      if (!invShowUpgradeResult()) render(true);
    }
  }

  function invShowUpgradeResult() {
    if (typeof document === 'undefined' || typeof invCardModal !== 'function' || !panelOpen || !invResultCard || !shadow?.querySelector('.shell')) return false;
    const template = document.createElement('template');
    template.innerHTML = invCardModal();
    if (!template.content.querySelector('[data-inv-card-overlay]')) return false;
    shadow.querySelector('[data-inv-card-overlay]')?.remove();
    shadow.append(template.content);
    bindInventoryCardModal(shadow);
    return true;
  }

  // Модалка подтверждения прокачки — В расширении (shadow-DOM), а не браузерный confirm().
  function invConfirmModal() {
    if (!invConfirm) return '';
    const c = invConfirm;
    const m = INV_METHODS[c.method];
    if (!m && !c.craft) return '';
    const nextRank = invNextRank(c.rank);
    const idInfo = new Map();
    for (const card of (cardInv?.cards || [])) for (const id of card.itemIds) idInfo.set(id, card);
    // craft-подтверждение не содержит ids — превью-pairs не строится.
    const thumbs = Array.isArray(c.ids) ? c.ids.map(id => {
      const card = idInfo.get(id);
      return `<span class="inv-pair-card">${card?.image ? `<img src="${escapeAttr(card.image)}" alt="" loading="lazy" title="${escapeAttr([card.title, card.name].filter(Boolean).join(' · '))}">` : '<span class="inv-noimg">?</span>'}</span>`;
    }).join('<span class="inv-pair-op">+</span>') : '';
    return `
      <div class="deck-overlay" data-inv-confirm-overlay>
        <div class="inv-confirm-modal">
          <div class="inv-confirm-head"><b>Прокачка карт</b><button class="modal-close" type="button" data-inv-confirm-cancel aria-label="Закрыть">&times;</button></div>
          <div class="inv-confirm-body">
            ${c.craft
              ? `<p class="inv-confirm-lead">${c.body || ''}</p><p class="inv-confirm-note">Мержи уходят пачкой с паузой ~0,25с. Действие необратимо.</p>`
              : `<div class="inv-confirm-flow">${thumbs}<span class="inv-pair-op">=</span>${invResultFrame(nextRank)}</div>
            <p class="inv-confirm-lead">«<b>${escapeHtml(m.label)}</b>» · ранг ${escapeHtml(c.rank)} → ${escapeHtml(nextRank || '?')}</p>
            <p class="inv-confirm-note">Прокачать <b>${m.need}</b> карт(ы)? Действие необратимо — получишь 1 карту рангом выше (${escapeHtml(m.desc)}).</p>`}
          </div>
          <div class="inv-confirm-actions">
            <button type="button" data-inv-confirm-cancel>Отмена</button>
            <button type="button" class="primary" data-inv-confirm-ok>Прокачать</button>
          </div>
        </div>
      </div>`;
  }

  function inventoryTab() {
    if(inventoryIdentityPending)return '<div class="empty">Проверяю текущий аккаунт…</div>';
    const sub = invSubTab === 'custom' ? 'custom' : 'cards';
    const nav = `
      <div class="sub-tabs">
        <button class="sub-tab ${sub === 'cards' ? 'active' : ''}" data-inv-sub="cards">Карты</button>
        <button class="sub-tab ${sub === 'custom' ? 'active' : ''}" data-inv-sub="custom">Кастомизация</button>
      </div>`;
    return nav + (sub === 'custom' ? customInventoryView() : cardsInventoryView());
  }

  function cardsInventoryView() {
    const msg = invMsg ? `<div class="worn-row ${invMsg.ok ? '' : 'err'}" role="status"><span>${escapeHtml(invMsg.msg)}</span></div>` : '';
    const tabs = [['overview', 'Обзор'], ['same', 'Одинаковые'], ['exclusive', 'Эксклюзивный'], ['random', 'Рандомный']];
    const tabBar = `<div class="inv-navigation"><div class="inv-cards-tabs">${tabs.map(([id, label]) =>
      `<button type="button" class="inv-cards-tab ${invCardsTab === id ? 'active' : ''}" data-inv-cards-tab="${id}">${escapeHtml(label)}</button>`).join('')}</div>
      <button type="button" class="inv-refresh" data-action="inv-scan" ${cardInvLoading ? 'disabled' : ''} aria-label="Обновить инвентарь">${cardInvLoading ? 'Обновляю…' : '↻ Обновить'}</button></div>`;
    if (!cardInv) return tabBar + msg + `<div class="empty">${cardInvLoading ? 'Загружаю ваши карты…' : 'Нажмите «Обновить», чтобы загрузить инвентарь.'}</div>`;
    const content = invCardsTab === 'same' ? invSameContent()
      : ['exclusive', 'random'].includes(invCardsTab) ? invMethodContent(invCardsTab) : invAllCardsSection();
    return tabBar + msg + content;
  }

  function invTitleSelect(attribute, selected, options, allLabel = 'Все тайтлы') {
    return `<label class="inv-filter-field"><span>Тайтл</span><select ${attribute} aria-label="Тайтл">
      <option value="all" ${selected === 'all' ? 'selected' : ''}>${allLabel}</option>
      ${options.map(option => `<option value="${escapeAttr(option.id)}" ${selected === option.id ? 'selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}
    </select></label>`;
  }

  function invOverviewResults() {
    const visible = invVisibleCards();
    return `<div class="inv-results-line" role="status">Найдено карт: <b>${visible.length}</b>${visible.length > invVisibleLimit ? ` · показано ${invVisibleLimit}` : ''}</div>
      <div class="inv-card-grid" data-scroll-key="inv-grid">${visible.slice(0, invVisibleLimit).map(invCardTile).join('') || '<div class="empty">Карты не найдены. Измените поиск или фильтры.</div>'}</div>
      ${visible.length > invVisibleLimit ? '<button type="button" class="inv-more" data-inv-more>Показать ещё</button>' : ''}`;
  }

  // Overview contains the collection itself; upgrade methods have their own views.
  function invAllCardsSection() {
    const options = ReMangaInventoryView.titles(cardInv.cards);
    if (!options.some(option => option.id === invTitle)) invTitle = 'all';
    if (invBrowseRank !== 'all' && !invRanksPresent().includes(invBrowseRank)) invBrowseRank = 'all';
    return `<div class="inv-browser-controls">
      <label class="inv-search"><span>Поиск в коллекции</span><input type="search" data-inv-search value="${escapeAttr(invQuery)}" placeholder="Персонаж или название тайтла" aria-label="Поиск по персонажу или тайтлу" autocomplete="off"></label>
      <div class="inv-filter-row">${invTitleSelect('data-inv-title', invTitle, options)}
        <label class="inv-filter-field"><span>Ранг</span><select data-inv-rank-select aria-label="Ранг"><option value="all">Все ранги</option>${invRanksPresent().map(rank => `<option value="${rank}" ${invBrowseRank === rank ? 'selected' : ''}>${rank}</option>`).join('')}</select></label>
        <label class="inv-filter-field"><span>Сортировка</span><select data-inv-sort aria-label="Сортировка">${INV_SORTS.map(([id, label]) => `<option value="${id}" ${invSort === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      </div>
      <div class="inv-filter-bottom"><div class="inv-toggles">
        <label class="inv-toggle" title="Скрывает карты, у которых все копии пробуждены"><input type="checkbox" data-inv-hide-awk ${invHideAwakened ? 'checked' : ''}> Скрыть пробуждённые</label>
        <label class="inv-toggle"><input type="checkbox" data-inv-hide-ev ${invHideEV ? 'checked' : ''}> Скрыть EV</label>
        <label class="inv-toggle"><input type="checkbox" data-inv-hide-re ${invHideRE ? 'checked' : ''}> Скрыть RE</label>
      </div><button type="button" class="inv-reset" data-inv-reset>Сбросить фильтры</button></div>
    </div><div data-inv-overview-results>${invOverviewResults()}</div>`;
  }

  // Чипы рангов для способов прокачки (только F–B; «Все» = все подходящие сразу).
  function invUpRankChips() {
    const ranks = invEligibleRanksPresent();
    const active = INV_UP_RANKS.includes(invRank) ? invRank : 'all';
    const chip = (id, label) => `<button type="button" class="inv-chip ${active === id ? 'active' : ''}" data-inv-rank="${escapeAttr(id)}">${escapeHtml(label)}</button>`;
    return { html: `<div class="inv-chips">${chip('all', 'Все')}${ranks.map(r => chip(r, r)).join('')}</div>`, ranks };
  }
  // Целевые ранги для показа: выбран конкретный F–B → он один; иначе все подходящие.
  function invUpTargetRanks(ranks) { return INV_UP_RANKS.includes(invRank) ? [invRank] : ranks; }

  function invThumb(entry, titleForTip) {
    const tip = escapeAttr([titleForTip ? entry.title : '', entry.name].filter(Boolean).join(' · '));
    const preview = Number(entry.cardId || 0) > 0
      ? ` data-inv-card="${Number(entry.cardId)}" role="button" tabindex="0" aria-label="Открыть карту: ${escapeAttr(entry.name || entry.title || '')}" title="Открыть карту крупно"`
      : '';
    return `<span class="inv-pair-card"${preview}>${entry.image ? `<img src="${escapeAttr(entry.image)}" alt="" loading="lazy" title="${tip}">` : '<span class="inv-noimg">?</span>'}</span>`;
  }
  function invResultFrame(nextRank) {
    return `<span class="inv-pair-result"><span class="inv-pair-q">?</span><span class="inv-card-rank r-${escapeAttr(String(nextRank || '').toLowerCase())}">${escapeHtml(nextRank || '?')}</span></span>`;
  }

  // ===== «Одинаковые» (Обычный, type1): ⬛+⬛=[ранг выше] по парам одного тайтла+ранга =====
  function invSameContent() {
    const { html: chips, ranks } = invUpRankChips();
    const options = ReMangaInventoryView.upgradeTitles(cardInv.cards, INV_UP_RANKS.includes(invRank) ? invRank : 'all');
    if (!options.some(option => option.id === invSameTitle)) invSameTitle = 'all';
    return `<div class="inv-browser-controls inv-same-controls">
      <label class="inv-search"><span>Поиск тайтла для апгрейда ${invInfoIcon('regular')}</span><input type="search" data-inv-same-search value="${escapeAttr(invSameQuery)}" placeholder="Название тайтла с доступной парой" aria-label="Поиск тайтла для апгрейда" autocomplete="off"></label>
      ${invTitleSelect('data-inv-same-title', invSameTitle, options, 'Все тайтлы с парами')}
    </div><div class="inv-toolbar">${chips}</div>
    <div class="inv-same-wrap" data-inv-same-results data-scroll-key="inv-same">${invSameResults(ranks)}</div>`;
  }

  function invSameResults(ranks = invEligibleRanksPresent()) {
    let body = '';
    for (const rank of invUpTargetRanks(ranks)) {
      const groups = ReMangaInventoryView.upgradeGroups(cardInv?.cards, rank, invSameQuery, invSameTitle);
      if (!groups.length) continue;
      let sec = '';
      for (const g of groups) {
        let rows = '';
        for (const pair of g.pairs) {
          const ids = `${pair.a.id},${pair.b.id}`;
          const busy = invBusy.startsWith(`regular:${rank}:`) && invBusy.endsWith(ids);
          rows += `<div class="inv-pair">
            <div class="inv-pair-flow">${invThumb(pair.a)}<span class="inv-pair-op">+</span>${invThumb(pair.b)}<span class="inv-pair-op">=</span>${invResultFrame(g.nextRank)}</div>
            <button class="primary inv-merge" data-inv-merge="${escapeAttr(ids)}" data-inv-merge-rank="${escapeAttr(rank)}" title="Прокачать эту пару без дополнительного подтверждения" ${(busy || invBusy) ? 'disabled' : ''}>${busy ? 'Прокачка…' : 'Прокачать'}</button>
          </div>`;
        }
        if (g.leftover) rows += `<div class="inv-pair leftover"><div class="inv-pair-flow">${invThumb(g.leftover)}<span class="inv-pair-need">нужна ещё 1 карта этого тайтла+ранга для пары</span></div></div>`;
        sec += `<div class="inv-same-group"><div class="inv-same-title"><span class="inv-same-name">${escapeHtml(g.title)}</span><span>пар: ${g.pairs.length}${g.leftover ? ' · +1 без пары' : ''}</span></div>${rows}</div>`;
      }
      body += `<div class="inv-rank-sec"><div class="inv-rank-sec-head">Ранг ${escapeHtml(rank)} → ${escapeHtml(invNextRank(rank) || '?')}</div>${sec}</div>`;
    }
    if (!body) body = `<div class="empty">${invSameQuery || invSameTitle !== 'all' ? 'Подходящие пары не найдены. Измените поиск или фильтр тайтла.' : 'Нет доступных пар: нужны 2 свободные карты одного тайтла и ранга F–B. Избранные и пробуждённые копии не используются.'}</div>`;
    return body;
  }

  // ===== «Эксклюзивный»/«Рандомный» (type2/3): 3 карты одного ранга → 1 рангом выше =====
  function invMethodContent(method) {
    const info = `<div class="inv-method-info">${escapeHtml(method === 'exclusive'
      ? '3 карты одного ранга (можно разные тайтлы) → 1 карта рангом выше из одного из этих тайтлов.'
      : '3 карты одного ранга → 1 карта рангом выше из любого тайтла.')}${invInfoIcon(method)}</div>`;
    const { html: chips, ranks } = invUpRankChips();
    if (!ranks.length) return info + `<div class="empty">Нет прокачиваемых карт (ранги F–B).</div>`;
    let body = '';
    for (const rank of invUpTargetRanks(ranks)) {
      const entries = invRankPoolEntries(rank);
      const nextRank = invNextRank(rank);
      if (!entries.length) continue;
      if (entries.length < 3) {
        body += `<div class="inv-method-block"><div class="inv-rank-sec-head">Ранг ${escapeHtml(rank)} → ${escapeHtml(nextRank || '?')}</div><span class="inv-pair-need">Нужно ≥3 карт (есть ${entries.length}).</span></div>`;
        continue;
      }
      const triples = Math.floor(entries.length / 3);
      const busy = invBusy.startsWith(`${method}:${rank}:`);
      const preview = entries.slice(0, 3).map(e => invThumb(e, true)).join('<span class="inv-pair-op">+</span>');
      body += `<div class="inv-method-block">
        <div class="inv-rank-sec-head">Ранг ${escapeHtml(rank)} → ${escapeHtml(nextRank || '?')} · пул ${entries.length} · троек ${triples}</div>
        <div class="inv-pair">
          <div class="inv-pair-flow">${preview}<span class="inv-pair-op">=</span>${invResultFrame(nextRank)}</div>
          <button class="primary" data-inv-up="${method}" data-inv-up-rank="${escapeAttr(rank)}" ${(busy || invBusy) ? 'disabled' : ''}>${busy ? '…' : 'Прокачать ×3'}</button>
        </div>
      </div>`;
    }
    if (!body) body = `<div class="empty">Нет пулов ≥3 карт для выбранного ранга.</div>`;
    return `<div class="inv-toolbar mono">${info}</div><div class="inv-toolbar">${chips}</div><div class="inv-same-wrap" data-scroll-key="inv-method">${body}</div>`;
  }

  // ===== «⚡ Кафт»: авто-стратегия — минимум карт на максимум повышений.
  // Сначала пары одного тайтла+ранга (Обычный, 2 карты), затем свободные остатки
  // того же ранга тройками (Рандомный, 3 карты). Едет пачкой без модалок на мерж.
  function invCraftPlan(rank) {
    const items = [];
    const used = new Set();
    for (const g of invSameGroups(rank)) {
      for (const p of g.pairs) {
        if (!used.has(p.a.id) && !used.has(p.b.id)) {
          items.push({ type: 1, ids: [p.a.id, p.b.id], label: `${g.title} · ${rank}` });
          used.add(p.a.id); used.add(p.b.id);
        }
      }
    }
    // Остатки без пары — Рандомный: любые 3 копии одного ранга.
    const leftovers = invRankPoolEntries(rank).filter(e => !used.has(e.id));
    for (let i = 0; i + 2 < leftovers.length; i += 3) {
      items.push({ type: 3, ids: leftovers.slice(i, i + 3).map(e => e.id), label: `остатки ${rank}` });
    }
    return items;
  }
  function invCraftCount(rank) {
    const plan = invCraftPlan(rank);
    const pairs = plan.filter(i => i.type === 1).length;
    const triples = plan.filter(i => i.type === 3).length;
    return { plan, pairs, triples, ups: pairs + triples };
  }

  async function invCraftStart(rank) {
    const { pairs, triples, ups } = invCraftCount(rank);
    if (!ups) { invMsg = { ok: false, msg: `Нет материала для кафта ранга ${rank}: нужны пары одного тайтла или ≥3 любых копий ранга ${rank}.` }; render(true); return; }
    if (invCraftQueue || invBusy) { invMsg = { ok: false, msg: 'Дождись завершения текущей прокачки.' }; render(true); return; }
    const note = `${pairs} пар(ы) по 2 карты${triples ? ` + ${triples} тройки(ек) остатков по 3` : ''}`;
    invConfirm = {
      craft: true,
      rank,
      plan: invCraftPlan(rank),
      body: `⚡ Кафт ранга <b>${escapeHtml(rank)}</b> → ${escapeHtml(invNextRank(rank) || '?')}: <b>${ups}</b> повышений (${note}). Потратится ${pairs * 2 + triples * 3} карт.`
    };
    render(true);
  }

  async function invCraftRunQueue() {
    const c = invConfirm;
    const plan = Array.isArray(c?.plan) ? c.plan.slice() : [];
    const rank = String(c?.rank || '');
    invConfirm = null;
    if (!plan.length || invCraftQueue) { render(true); return; }
    invCraftQueue = { items: plan, done: 0, total: plan.length, failed: 0, rank };
    captureScroll(); render(true);
    let stopMsg = '';
    let ok = true;
    while (invCraftQueue.items.length) {
      const job = invCraftQueue.items[0];
      try {
        const st = await send('rh_merge_cards', { itemIds: job.ids, type: job.type });
        const nc = st?.stats?.lastMergeCard;
        invConsume(job.ids);
        if (nc && nc.cardId && cardInv) {
          const existing = (cardInv.cards || []).find(x => x.cardId === nc.cardId);
          if (existing) existing.count += 1;
          else (cardInv.cards ||= []).push({ ...nc, count: 1, itemIds: [], awakened: 0, favorite: false, isUpgradable: false, battle: null });
          cardInv.totalCards = (cardInv.cards || []).reduce((sum, x) => sum + Math.max(0, x.count), 0);
        }
        invCraftQueue.done += 1;
      } catch (e) {
        invCraftQueue.failed += 1;
        ok = false;
        stopMsg = `⚡ Кафт ранга ${rank} остановлен: ${invCraftQueue.done}/${invCraftQueue.total} прошло · сбой: ${e.message || e}`;
        break;   // первая ошибка — не долбим сервер
      }
      invCraftQueue.items.shift();
      render(true);
      if (invCraftQueue.items.length) await new Promise(r => setTimeout(r, 250)); // минимальная пауза между мержами
    }
    if (!stopMsg) stopMsg = `⚡ Кафт ранга ${rank} завершён: ${invCraftQueue.done} повышений.`;
    invMsg = { ok, msg: stopMsg };
    invCraftQueue = null;
    render(true);
  }

  function invCraftContent() {
    const info = `<div class="inv-method-info">⚡ Кафт: тратит минимум карт на максимум повышений — сначала пары одного тайтла (Обычный), затем остатки тройками (Рандомный). Батч без модалок, одно подтверждение на весь ранг.</div>`;
    const { html: chips, ranks } = invUpRankChips();
    if (!ranks.length) return info + `<div class="empty">Нет прокачиваемых карт (ранги F–B).</div>`;
    const rows = [];
    for (const rank of invUpTargetRanks(ranks)) {
      const { pairs, triples, ups } = invCraftCount(rank);
      const busy = Boolean(invCraftQueue) || Boolean(invBusy);
      rows.push(`<div class="inv-method-block">
        <div class="inv-craft-line">
          <div><b>Ранг ${escapeHtml(rank)} → ${escapeHtml(invNextRank(rank) || '?')}</b>
            <span class="inv-craft-detail">${ups ? `повышений: ${ups} · потратится карт: ${pairs * 2 + triples * 3}${triples ? ` (${pairs} пар + ${triples} тройки)` : ''}` : 'нет материала: нужны пары одного тайтла или ≥3 копий ранга'}</span></div>
          <button class="primary" data-inv-craft="${escapeAttr(rank)}" ${(busy || !ups) ? 'disabled' : ''}>${ups ? `⚡ Кафт · ${ups}` : '—'}</button>
        </div>
      </div>`);
    }
    return `<div class="inv-toolbar mono">${info}</div><div class="inv-toolbar">${chips}</div><div class="inv-same-wrap" data-scroll-key="inv-craft">${rows.join('')}</div>`;
  }

  function invCardTile(c) {
    const badges = [];
    if (c.count >= 2) badges.push(`<span class="inv-b count">×${c.count}</span>`);
    if (c.favorite) badges.push(`<span class="inv-b fav" title="Избранное">★</span>`);
    if (c.animated) badges.push(`<span class="inv-b anim" title="Анимированная">▶</span>`);
    if (c.awakened) badges.push(`<span class="inv-b awk" title="Пробуждённых: ${c.awakened}">⚡${c.awakened}</span>`);
    return `
      <div class="inv-card ${c.count >= 2 ? 'dup' : ''}" data-inv-card="${c.cardId}" role="button" tabindex="0" aria-label="Открыть карту: ${escapeAttr(c.name)}" title="Открыть карту">
        <div class="inv-card-cover">
          ${c.image ? (c.animated && isVideoUrl(c.image)
            ? `<video src="${escapeAttr(c.image)}" preload="metadata" muted playsinline aria-label="${escapeAttr(c.name)}"></video>`
            : `<img src="${escapeAttr(c.image)}" alt="" loading="lazy">`) : '<div class="drop-empty">?</div>'}
          <span class="inv-card-rank r-${escapeAttr(String(c.rank).toLowerCase())}">${escapeHtml(c.rank)}</span>
          ${badges.length ? `<div class="inv-card-badges">${badges.join('')}</div>` : ''}
        </div>
        <b>${escapeHtml(c.name)}</b>
        <span>${escapeHtml(c.title || '—')}</span>
      </div>`;
  }

  // Модалка карты (клик по плитке или результат апгрейда): все данные уже в инвентаре.
  function invCardModal() {
    const c = invResultCard || (invSelectedCardId ? (cardInv?.cards || []).find(x => x.cardId === invSelectedCardId) : null);
    if (!c) return '';
    const isResult = !!invResultCard, b = c.battle;
    const theme = typeof activeHelperTheme === 'function' ? activeHelperTheme() : 'midnight';
    const rank = String(c.rank || '—'), rankLc = escapeAttr(rank.toLowerCase());
    const stars = n => '★'.repeat(Math.max(0, Math.min(5, Number(n) || 0))) + '☆'.repeat(Math.max(0, 5 - Math.min(5, Number(n) || 0)));
    const num = n => n == null || n === '' || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('ru-RU');
    const help = text => `<span class="cardx-help" tabindex="0" role="img" aria-label="${escapeAttr(text)}" title="${escapeAttr(text)}">?</span>`;
    const cover = c.image
      ? (c.animated && isVideoUrl(c.image)
        ? `<video src="${escapeAttr(c.image)}" autoplay loop muted playsinline aria-label="${escapeAttr(c.name)}"></video>`
        : `<img src="${escapeAttr(c.image)}" alt="${escapeAttr(c.name)}" decoding="async" ${isResult ? 'fetchpriority="high"' : ''}>`)
      : '<span class="cardx-no-art">Нет изображения</span>';
    const mangaUrl = c.titleDir ? escapeAttr(location.origin + '/manga/' + c.titleDir) : '';
    const userUrl = c.authorId ? escapeAttr(location.origin + '/user/' + c.authorId) : '';
    const metric = (label, value, type) => type
      ? `<button type="button" class="cardx-metric cardx-metric-link" data-card-list="${type}" aria-label="${escapeAttr(label)}: ${num(value)}. Открыть список"><span>${label} <i>↗</i></span><b>${num(value)}</b></button>`
      : `<div class="cardx-metric"><span>${label}</span><b>${num(value)}</b></div>`;
    const row = (label, value) => `<div class="cardx-fact"><dt>${label}</dt><dd>${value}</dd></div>`;
    const battleBlock = b ? `<section class="cardx-battle"><h3>Боевая карта ${help('Параметры лучшей пробуждённой копии в твоём инвентаре.')}</h3>
      <dl class="cardx-facts">${row('Потенциал', escapeHtml(stars(b.potential)))}${row('Усиление', '+' + num(b.enhancement))}</dl>
      <div class="cardx-battle-stats">${metric('Атака', b.atk)}${metric('Защита', b.defense)}${metric('Здоровье', b.hp)}</div>
      ${b.skillName ? `<div class="cardx-skill"><b>${escapeHtml(b.skillName)}</b><span>${escapeHtml(stars(b.skillStar))}</span>${b.skillDesc ? `<p>${escapeHtml(b.skillDesc)}</p>` : ''}</div>` : ''}</section>` : '';
    const desc = String(c.description || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim();
    const inner = invCardList ? invCardListView() : `
      <div class="cardx-heading"><span class="cardx-eyebrow">${isResult ? 'Результат апгрейда' : 'Коллекция · карта'}</span>${isResult ? '<span class="cardx-won">✓ Карта получена</span>' : ''}</div>
      <div class="cardx-layout">
        <div class="cardx-art"><div class="cardx-cover r-${rankLc}">${cover}</div><span class="cardx-art-caption">${c.animated ? 'Анимированная карта' : 'Коллекционная карта'} · #${escapeHtml(c.cardId)}</span></div>
        <div class="cardx-details">
          <div class="cardx-identity"><span class="cardx-rank r-${rankLc}">Ранг ${escapeHtml(rank)}</span>${c.favorite ? '<span class="cardx-fav" title="В избранном">★ Избранное</span>' : ''}</div>
          <h2 class="cardx-name">${escapeHtml(c.name)}</h2>
          ${mangaUrl ? `<a class="cardx-link" href="${mangaUrl}" target="_blank" rel="noopener">${escapeHtml(c.title || 'Тайтл')} <i>↗</i></a>` : (c.title ? `<div class="cardx-title-plain">${escapeHtml(c.title)}</div>` : '')}
          <div class="cardx-owned"><span>В твоей коллекции</span><strong>${num(c.count)} <small>шт.</small></strong>${c.awakened ? `<span class="cardx-awakened">Пробуждены ${num(c.awakened)}</span>` : ''}</div>
          <section class="cardx-community"><h3>О карте ${help('Статистика владельцев, желаний и обмена обновляется на сайте раз в сутки. Рейтинг — голоса пользователей, не боевая сила.')}</h3>
            <div class="cardx-metrics">${metric('Выпущено', c.issued)}${metric('Владельцы', c.owners)}${metric('Хотят карту', c.wishes, 'wishes')}${metric('Обменивают', c.exchange)}</div>
            <dl class="cardx-facts">${row('Рейтинг', num(c.score))}${c.author ? row('Автор', userUrl ? `<a href="${userUrl}" target="_blank" rel="noopener">${escapeHtml(c.author)} ↗</a>` : escapeHtml(c.author)) : ''}${typeof c.isUpgradable === 'boolean' ? row('Улучшение', c.isUpgradable ? 'Доступно для этого вида' : 'Недоступно для этого вида') : ''}</dl>
          </section>
          ${battleBlock}
          ${desc ? `<section class="cardx-description"><h3>Описание</h3><p>${escapeHtml(desc)}</p></section>` : ''}
          <div class="cardx-actions"><button type="button" class="cardx-btn cardx-primary" data-card-list="sources">Источники получения <span>↗</span></button><button type="button" class="cardx-btn" data-inv-card-close>Готово</button></div>
        </div>
      </div>`;
    return `<div class="deck-overlay cardx-overlay theme-${escapeAttr(theme)}" data-inv-card-overlay ${isResult ? 'data-inv-result-fast' : ''}>
      <div class="cardx-modal r-${rankLc} ${invCardList ? 'cardx-list-mode' : ''}" role="dialog" aria-modal="true" aria-label="${escapeAttr('Карта: ' + c.name)}" data-scroll-key="cardx-detail">
        <button class="modal-close cardx-close" type="button" data-inv-card-close aria-label="Закрыть">&times;</button>${inner}
      </div></div>`;
  }

  // Под-вид модалки: список желающих (Хочу) или источники выпадения.
  function invCardListView() {
    const L = invCardList || {};
    const titles = { wishes: '❤ Хотят эту карту', sources: '🎴 Откуда выпадает' };
    let body;
    if (L.loading) body = '<div class="cardx-list-empty">Загрузка…</div>';
    else if (L.error) body = `<div class="cardx-list-empty err">${escapeHtml(L.error)}</div>`;
    else if (L.type === 'wishes') {
      body = (L.items || []).length
        ? `<div class="cardx-users">${L.items.map(u => `<a class="cardx-user" href="${escapeAttr(location.origin + '/user/' + u.id)}" target="_blank" rel="noopener">
            <img src="${escapeAttr(u.avatar || '')}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
            <span class="cardx-user-tx"><b>${escapeHtml(u.username || '—')}${u.premium ? ' <i class="cardx-prem">Prem</i>' : ''}</b>${u.tagline ? `<small>${escapeHtml(u.tagline)}</small>` : ''}</span>
            <i class="cardx-go">↗</i></a>`).join('')}</div>`
        : '<div class="cardx-list-empty">Пока никто не хочет эту карту.</div>';
    } else if (L.type === 'sources') {
      const s = L.sources || {};
      const rows = [];
      for (const d of (s.decks || [])) rows.push(`<div class="cardx-src"><b>🎴 ${escapeHtml(d.name || 'Колода')}</b>${d.type ? `<small>${escapeHtml(d.type === 'random' ? 'Случайная колода' : d.type)}</small>` : ''}</div>`);
      for (const rc of (s.rare_collections || [])) rows.push(`<div class="cardx-src"><b>💎 ${escapeHtml(rc.name || 'Редкая коллекция')}</b></div>`);
      if (s.can_drop_by_reading) rows.push('<div class="cardx-src"><b>📖 Выпадает при чтении глав</b></div>');
      if (s.can_be_obtained_via_upgrade) rows.push('<div class="cardx-src"><b>⬆️ Можно получить прокачкой</b></div>');
      body = rows.length ? `<div class="cardx-srcs">${rows.join('')}</div>` : '<div class="cardx-list-empty">Нет данных об источниках.</div>';
    } else body = '';
    return `
      <div class="cardx-list-head">
        <button type="button" class="cardx-back" data-card-list-back>← Назад</button>
        <b>${escapeHtml(titles[L.type] || '')}</b>
      </div>
      <div class="cardx-list-body" data-scroll-key="cardx-list">${body}</div>`;
  }

  // Загрузка под-вида (список желающих / источники) — same-origin fetch с куками.
  async function invOpenCardList(type, cardId) {
    if (!cardId) return;
    invCardList = { type, cardId, loading: true, items: [], sources: null, error: '' };
    render(true);
    try {
      if (type === 'wishes') {
        const r = await rhApi(`/api/v2/inventory/wishes/${cardId}/?count=50&page=1`);   // max count = 50
        if (!r.ok) throw new Error(apiErrText(r.data, r.status));
        invCardList.items = (r?.data?.results || []).map(x => ({
          id: x.user?.id, username: x.user?.username, tagline: x.user?.tagline,
          avatar: mediaUrl(x.user?.avatar?.mid || x.user?.avatar?.high || ''), premium: !!x.user?.is_premium
        })).filter(u => u.id);
      } else if (type === 'sources') {
        const r = await rhApi(`/api/v2/inventory/cards/${cardId}/sources/`);
        if (!r.ok) throw new Error(apiErrText(r.data, r.status));
        invCardList.sources = r?.data || null;
      }
    } catch (e) {
      if (invCardList) invCardList.error = 'Не удалось загрузить: ' + (e.message || e);
    } finally {
      if (invCardList) invCardList.loading = false;
      render(true);
    }
  }

  // ===== Кастомизация (владеемые предметы) =====
  const CUSTOM_CATS = [['avatars', 'Аватары'], ['frames', 'Рамки'], ['wallpapers', 'Обои'], ['theme', 'Темы'], ['emoji', 'Эмодзи']];
  const CUSTOM_TYPE = { avatars: 'avatar', frames: 'frame', wallpapers: 'wallpaper', theme: 'theme', emoji: 'pack' };

  async function loadCustomInv(_cat,passive=false) {
    if (customLoading) return;
    if(passive&&myUserId){const owner=myUserId,saved=await inventoryViewCache?.read(owner,'custom');if(owner!==myUserId)return;if(saved){customInv=saved.buckets;customInvCheckedAt=saved.checkedAt;render(true,true);if(Date.now()-customInvCheckedAt<60000)return;}}
    customLoading = true; customMsg = null; captureScroll(); render(true,passive);
    try {
      const uid = await getMyUserId();
      if (!uid) throw new Error('не удалось определить аккаунт');
      // Native inventory requires item_type on every page; next omits that filter.
      // is_bought is not ownership: event/free items can have is_bought:false.
      const buckets = { avatars: [], frames: [], wallpapers: [], theme: [], emoji: [] };
      const items=[];
      for (const [category] of CUSTOM_CATS) {
        items.push(...await ReMangaReadCache.pages(async page=>{const r=await rhApi(`/api/v2/inventory/items/customizations/${uid}/?item_type=${CUSTOM_TYPE[category]}&page=${page}`);if(!r.ok){const error=Error(apiErrText(r.data,r.status));error.status=r.status;throw error;}return r.data;},{limit:20}));
      }
        for (const it of items) {
          const rec = { id: it.id, isUsing: !!it.is_using };
          if (it.theme) {
            rec.kind = 'theme'; rec.name = it.theme.name || it.dir || `#${it.id}`;
            rec.image = vpMedia(it.theme.cover?.high || it.theme.cover?.mid || '');
            buckets.theme.push(rec);
          } else if (it.emoji_pack) {
            rec.kind = 'emoji'; rec.name = it.emoji_pack.name || it.dir || `#${it.id}`;
            rec.image = vpMedia(it.emoji_pack.emojis?.[0]?.image?.high || it.emoji_pack.emojis?.[0]?.image?.mid || it.emoji_pack.cover?.high || '');
            buckets.emoji.push(rec);
          } else if (it.image_item) {
            const t = it.image_item.type; const img = it.image_item.image || {};
            rec.kind = t; rec.name = it.image_item.name || it.dir || `#${it.id}`;
            rec.image = vpMedia(img.high || img.mid || img.low || '');
            if (t === 'avatar') buckets.avatars.push(rec);
            else if (t === 'frame') buckets.frames.push(rec);
            else if (t === 'wallpaper') buckets.wallpapers.push(rec);
          }
        }
      if(Number(await getMyUserId(true))!==uid)throw Error('Аккаунт сменился во время загрузки кастомизации.');
      customInv = buckets;
      customInvCheckedAt=Date.now();await inventoryViewCache?.write(uid,'custom',{buckets,checkedAt:customInvCheckedAt});
    } catch (e) {
      customMsg = { ok: false, msg: 'Не удалось загрузить: ' + (e.message || e) };
    } finally {
      customLoading = false; render(true, true);
    }
  }

  async function customEquip(id, isUsing) {
    if (customBusy) return;
    customBusy = Number(id); customMsg = null; captureScroll(); render(true);
    try {
      const path = isUsing ? '/api/v2/inventory/items/take-off/' : '/api/v2/inventory/items/put-on/';
      const r = await rhApi(path, { method: 'POST', body: { item_id: Number(id) } });
      if (!r.ok && ![200, 201, 204].includes(r.status)) throw new Error(apiErrText(r.data, r.status));
      const list = customInv[customCat] || [];
      // Эмодзи можно надеть несколько; остальное — эксклюзивно в категории.
      const single = customCat !== 'emoji';
      for (const it of list) {
        if (it.id === Number(id)) it.isUsing = !isUsing;
        else if (single && !isUsing) it.isUsing = false;
      }
      customMsg = { ok: true, msg: isUsing ? 'Снято ✅' : 'Надето ✅' };
      await inventoryViewCache?.write(myUserId,'custom',{buckets:customInv,checkedAt:customInvCheckedAt});
    } catch (e) {
      customMsg = { ok: false, msg: 'Не удалось: ' + (e.message || e) };
    } finally {
      customBusy = 0; render(true);
    }
  }

  function customInventoryView() {
    const msg = customMsg ? `<div class="worn-row" style="${customMsg.ok ? '' : 'color:#ff8f8f'}"><span>${escapeHtml(customMsg.msg)}</span></div>` : '';
    const cats = `<div class="cat-row">${CUSTOM_CATS.map(([id, label]) => `<button class="cat ${customCat === id ? 'active' : ''}" type="button" data-custom-cat="${id}">${label}${customInv[id] ? ` (${customInv[id].length})` : ''}</button>`).join('')}</div>`;
    const list = customInv[customCat];
    let body;
    if (customLoading && !list) body = `<div class="empty">Загружаю…</div>`;
    else if (!list) body = `<div class="empty">Нажми «Загрузить», чтобы увидеть предметы.</div>`;
    else if (!list.length) body = `<div class="empty">В этой категории куплённых предметов нет.</div>`;
    else body = `<div class="theme-grid">${list.map(it => `
      <button class="theme-card ${it.isUsing ? 'is-worn' : ''}" type="button" data-custom-equip="${it.id}" data-custom-using="${it.isUsing ? '1' : '0'}" ${customBusy === it.id ? 'disabled' : ''}>
        <div class="theme-thumb">${it.image ? (isVideoUrl(it.image) ? `<video src="${escapeAttr(it.image)}" autoplay loop muted playsinline></video>` : `<img src="${escapeAttr(it.image)}" alt="" loading="lazy">`) : (it.kind === 'theme' ? '🎨' : '?')}</div>
        <span class="theme-name">${escapeHtml(it.name)}</span>
        ${it.isUsing ? '<span class="theme-on">Надето</span>' : ''}
      </button>`).join('')}</div>`;
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Кастомизация</h3><p>Твои куплённые предметы. Клик — надеть/снять (реально на аккаунте, через put-on/take-off).</p></div>
          <button data-action="custom-load" ${customLoading ? 'disabled' : ''}>${customLoading ? 'Гружу…' : (list ? 'Обновить' : 'Загрузить')}</button>
        </div>
        ${cats}
        ${msg}
      </section>
      <section class="panel-card">${body}</section>`;
  }

  function packsTab() {
    const sub = ['mine', 'shop', 'sniper'].includes(packsSubTab) ? packsSubTab : 'mine';
    const nav = `<div class="sub-tabs">
      <button class="sub-tab ${sub === 'mine' ? 'active' : ''}" data-packs-sub="mine">📦 Мои паки</button>
      <button class="sub-tab ${sub === 'shop' ? 'active' : ''}" data-packs-sub="shop">🛒 Магазин колод</button>
      <button class="sub-tab ${sub === 'sniper' ? 'active' : ''}" data-packs-sub="sniper">🎯 Снайп колод</button>
    </div>`;
    return nav + (sub === 'shop' ? deckPoolTab() : sub === 'sniper' ? deckSniperTab() : packsMineView());
  }

  function currentSniperProfile() {
    const id = String(myUserId || '');
    return state?.deckSniperProfiles?.[id] || { enabled: false, targets: {}, catalog: [], logs: [], knownShopItemIds: [] };
  }

  function sniperStatusText(status) {
    return ({ armed: 'В очереди', waiting: 'Ожидает сервера', buying: 'Покупаю', completed: 'Куплено',
      failed: 'Отменено', uncertain: 'Нужна ручная проверка', disabled: 'Выключено' })[status] || 'Не настроено';
  }

  function sniperCountdownText(time) {
    const diff = Number(time) - Date.now();
    if (!Number.isFinite(diff) || !time) return 'Время неизвестно';
    if (diff <= 0) return 'Время старта наступило';
    const sec = Math.ceil(diff / 1000);
    const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600);
    const m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return [d ? `${d} д` : '', `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`].filter(Boolean).join(' ');
  }

  function updateSniperCountdowns() {
    if (!shadow || localTab !== 'packs' || packsSubTab !== 'sniper') return;
    for (const node of shadow.querySelectorAll('[data-sniper-countdown]')) {
      node.textContent = sniperCountdownText(Number(node.dataset.sniperCountdown));
      node.classList.toggle('is-due', Number(node.dataset.sniperCountdown) <= Date.now());
    }
  }

  function sniperDeckCard(deck, profile) {
    return ReMangaDeckSniperView.card(deck,profile,{countdown:sniperCountdownText,media:vpMedia,formatTime});
  }

  function deckSniperTab() {
    return ReMangaDeckSniperView.render({profile:currentSniperProfile(),mode:sniperInnerTab,busy:sniperLoading,message:sniperMessage,countdown:sniperCountdownText,media:vpMedia,formatTime});
  }

  async function refreshSniperCatalog(runNow = false) {
    if (sniperLoading) return;
    sniperLoading = true; sniperMessage = ''; render(true);
    try {
      state = await send(runNow ? 'rh_deck_sniper_run' : 'rh_deck_sniper_catalog');
      if(Number(state.deckSniperAccountId)!==Number(myUserId))await getMyUserId(true);
      sniperMessage = '';
    } catch (error) {
      sniperMessage = error?.message || String(error);
    } finally {
      sniperLoading = false; render(true, true); updateSniperCountdowns();
    }
  }

  function packsMineView() {
    if(inventoryIdentityPending)return '<div class="empty">Проверяю текущий аккаунт…</div>';
    const packsMatchAccount = myUserId && Number(state.packsAccountId || 0) === Number(myUserId);
    const packs = sortPacksForView(packsMatchAccount && Array.isArray(state.packs) ? state.packs : []);
    const total = packs.reduce((a, p) => a + (Number(p.count) || 0), 0);
    const head = `<section class="panel-card accent">
      <div class="section-head">
        <div><h3>📦 Мои паки</h3><p>Обложки и остатки берутся прямо из инвентаря ReManga. Список обновляется при открытии вкладки.</p></div>
        <button data-action="packs-refresh">Обновить</button>
      </div>
      ${packs.length ? `<div class="pack-summary-row">
        <div class="pack-stat">Всего паков: <b>${total}</b> · видов: <b>${packs.length}</b></div>
        <label class="pack-sort"><span>Сортировка</span><select data-pack-sort>
          <option value="recent-desc" ${packSort === 'recent-desc' ? 'selected' : ''}>По дате: новые</option>
          <option value="recent-asc" ${packSort === 'recent-asc' ? 'selected' : ''}>По дате: старые</option>
          <option value="count-desc" ${packSort === 'count-desc' ? 'selected' : ''}>По количеству: больше</option>
          <option value="count-asc" ${packSort === 'count-asc' ? 'selected' : ''}>По количеству: меньше</option>
          <option value="name-asc" ${packSort === 'name-asc' ? 'selected' : ''}>По названию: А–Я</option>
          <option value="name-desc" ${packSort === 'name-desc' ? 'selected' : ''}>По названию: Я–А</option>
        </select></label>
      </div>` : ''}
    </section>`;
    const grid = packs.length
      ? `<section class="panel-card"><div class="pack-grid">${packs.map(packTile).join('')}</div></section>`
      : `<section class="panel-card"><div class="empty">Паков нет. Купи колоду во вкладке «🛒 Магазин колод» или получи в батлпассе/событиях — список подтянется автоматически.</div></section>`;
    return head + pendingPackSummary() + grid;
  }

  function packOrderValue(pack) {
    const serverDate = Date.parse(pack?.newestAt || '');
    if (Number.isFinite(serverDate)) return serverDate;
    // API инвентаря пока не отдаёт дату для старых экземпляров. Его instance id
    // монотонный, поэтому сохраняем реальный порядок получения без выдуманной даты.
    return Number(pack?.lastInstanceId || Math.max(0, ...(pack?.instanceIds || []).map(Number).filter(Number.isFinite)) || 0);
  }

  function sortPacksForView(source) {
    const packs = source.slice();
    const byName = (a, b) => String(a?.name || '').localeCompare(String(b?.name || ''), 'ru', { sensitivity: 'base' });
    packs.sort((a, b) => {
      if (packSort === 'count-desc') return (Number(b?.count) || 0) - (Number(a?.count) || 0) || byName(a, b);
      if (packSort === 'count-asc') return (Number(a?.count) || 0) - (Number(b?.count) || 0) || byName(a, b);
      if (packSort === 'name-desc') return -byName(a, b);
      if (packSort === 'name-asc') return byName(a, b);
      if (packSort === 'recent-asc') return packOrderValue(a) - packOrderValue(b) || byName(a, b);
      return packOrderValue(b) - packOrderValue(a) || byName(a, b);
    });
    return packs;
  }

  function packDateLabel(pack) {
    const raw = pack?.newestAt || '';
    const time = Date.parse(raw);
    if (Number.isFinite(time)) {
      return `Получен ${new Date(time).toLocaleDateString('ru-RU', { day: '2-digit', month: 'short', year: 'numeric' })}`;
    }
    return 'Порядок получения определён сервером';
  }

  function packTile(p) {
    const cnt = Number(p.count) || 0;
    const busy = openingPackId && String(openingPackId) === String(p.id);
    const anyBusy = !!openingPackId;
    const covers = [...new Set([p.cover, ...(Array.isArray(p.coverCandidates) ? p.coverCandidates : [])]
      .map(value => vpMedia(value))
      .filter(Boolean))];
    const cover = covers[0] || '';
    const encodedCovers = encodeURIComponent(JSON.stringify(covers));
    return `<article class="pack-tile">
      <div class="pack-cover is-retrying">
        <img data-pack-cover data-pack-id="${escapeAttr(String(p.id))}" data-pack-cover-candidates="${escapeAttr(encodedCovers)}" ${cover ? `src="${escapeAttr(cover)}"` : ''} alt="${escapeAttr(p.name || 'Пак')}" loading="lazy" decoding="async">
        <div class="pack-cover-fallback"><span class="pack-empty-shape" aria-hidden="true"></span><b>Обложка недоступна</b><button type="button" data-pack-cover-retry>Повторить</button></div>
        ${cnt ? `<span class="pack-tile-cnt">×${cnt}</span>` : ''}
        ${p.level ? `<span class="pack-level">${escapeHtml(p.level)}</span>` : ''}
      </div>
      <div class="pack-tile-copy">
        <b title="${escapeAttr(p.name || '')}">${escapeHtml(p.name || 'Пак')}</b>
        ${p.newestAt ? `<span>${escapeHtml(packDateLabel(p))}</span>` : ''}
      </div>
      <div class="pack-tile-actions"><button type="button" class="pack-preview-btn" data-pack-preview="${escapeAttr(String(p.id))}" aria-label="${escapeAttr('Посмотреть колоду: '+p.name)}" title="Состав колоды"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button><button class="primary pack-open-btn" data-pack-open="${escapeAttr(String(p.id))}" ${(anyBusy || cnt <= 0) ? 'disabled' : ''}>${busy ? 'Открываю…' : 'Открыть'}</button></div>
    </article>`;
  }

  function bindPackCoverImage(image) {
    const coverNode = image.closest('.pack-cover');
    const id = Number(image.dataset.packId);
    let candidates = [];
    try { candidates = JSON.parse(decodeURIComponent(image.dataset.packCoverCandidates || '[]')); } catch (_) {}
    let failed = false,entered=false,attempted=false,fallbackTimer=null;
    const markLoaded = () => {
      clearTimeout(fallbackTimer);
      failed = false;
      coverNode?.classList.remove('is-fallback', 'is-retrying');
    };
    const markFailed = () => {
      failed = true;
      coverNode?.classList.remove('is-retrying');
      coverNode?.classList.add('is-fallback');
    };
    const show = dataUrl => {
      if (!image.isConnected) return;
      coverNode?.classList.remove('is-fallback');
      image.src = dataUrl;
    };
    const load = async (force = false) => {
      if(attempted&&!force)return;attempted=true;
      if (!id) return markFailed();
      if (!force && packArtworkCache.has(id)) { show(packArtworkCache.get(id)); return; }
      if (force) packArtworkCache.delete(id);
      if (!image.naturalWidth || failed) {
        coverNode?.classList.remove('is-fallback');
        coverNode?.classList.add('is-retrying');
      }
      try {
        if (!packArtworkRequests.has(id)) {
          const request = ReMangaRuntime.withDeadline(send('rh_pack_cover', { deckId: id, candidates, force }), 60000,
            'Не удалось дождаться обложки').then(result => {
              if (!/^data:image\/(webp|png|jpeg|gif|avif);base64,/.test(result?.dataUrl || '')) throw new Error('Обложка не получена');
              packArtworkCache.set(id, result.dataUrl);
              while (packArtworkCache.size > 32) packArtworkCache.delete(packArtworkCache.keys().next().value);
              return result.dataUrl;
            }).finally(() => packArtworkRequests.delete(id));
          packArtworkRequests.set(id, request);
        }
        show(await packArtworkRequests.get(id));
      } catch (_) {
        if (!image.isConnected) return;
        if (image.naturalWidth > 0 && !failed) markLoaded(); else markFailed();
      }
    };
    image.addEventListener('load', markLoaded);
    image.addEventListener('error',()=>{markFailed();if(entered)load();});
    coverNode?.querySelector('[data-pack-cover-retry]')?.addEventListener('click', () => load(true));
    const begin=()=>{if(!image.isConnected)return;entered=true;if(packArtworkCache.has(id))return load();if(image.complete&&image.naturalWidth>0)return markLoaded();if(!image.getAttribute('src')||image.complete)return load();fallbackTimer=setTimeout(()=>{if(image.isConnected&&!image.naturalWidth)load();},2000);};
    image.__loadPackCover=begin;
    if(packArtworkCache.has(id)||!packCoverObserver)begin();else packCoverObserver.observe(image);
  }

  const RANK_LABEL = { rank_s: 'S', rank_a: 'A', rank_b: 'B', rank_c: 'C', rank_d: 'D', rank_e: 'E', rank_f: 'F' };
  function deckPoolTab() {
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Магазин колод</h3><p>Оригинальные паки ReManga · содержимое, гаранты и условия покупки</p></div>
          <button data-action="decks-load" ${shopLoading ? 'disabled' : ''}>${shopLoading ? 'Загружаю…' : 'Обновить'}</button>
        </div>
        <div class="shop-categories" role="group" aria-label="Категория колод">
          ${[['active', 'Активные'], ['guild', 'Гильдейские'], ['inactive', 'Неактивные']].map(([key, label]) => `<button data-shop-category="${key}" aria-pressed="${shopCategory === key}" class="${shopCategory === key ? 'primary' : ''}">${label}</button>`).join('')}
        </div>
        <p class="shop-status" role="status">${shopLoading ? 'Загружаю страницу…' : `Страница ${shopPage} · показано ${shopDecks.length} колод`}</p>
        ${shopError ? `<p role="alert">${escapeHtml(shopError)} <button data-action="decks-retry">Повторить</button></p>` : ''}
        ${poolLoading ? '<p role="status">Загружаю содержимое колоды…</p>' : ''}
        ${poolError ? `<p role="alert">${escapeHtml(poolError)} <button data-action="deck-pool">Повторить</button></p>` : ''}
        ${renderDeckPool()}
        <div class="pack-grid shop-pack-grid" aria-busy="${shopLoading}">${shopDecks.map(shopDeckTile).join('')}</div>
        ${!shopLoading && !shopError && !shopDecks.length ? '<p>В этой категории пока нет колод.</p>' : ''}
        <div class="shop-pagination">
          <button data-shop-page="${shopPage - 1}" ${shopLoading || shopPage <= 1 ? 'disabled' : ''}>← Назад</button>
          <span>${shopPage}</span>
          <button data-shop-page="${shopPage + 1}" ${shopLoading || !shopHasNext ? 'disabled' : ''}>Далее →</button>
        </div>
      </section>
    `;
  }

  function shopDeckTile(d) {
    const info = deckBuyInfo(d);
    const candidates = encodeURIComponent(JSON.stringify([d.cover].filter(Boolean).map(vpMedia)));
    return `<article class="pack-tile shop-pack ${String(d.id) === viewDeckId ? 'is-selected' : ''}">
      <div class="pack-cover is-retrying">
        <img data-pack-cover data-pack-id="${d.id}" data-pack-cover-candidates="${escapeAttr(candidates)}" ${d.cover ? `src="${escapeAttr(vpMedia(d.cover))}"` : ''} alt="${escapeAttr(d.name)}" loading="lazy" decoding="async">
        <div class="pack-cover-fallback"><span class="pack-empty-shape" aria-hidden="true"></span><b>Обложка недоступна</b><button type="button" data-pack-cover-retry>Повторить</button></div>
      </div>
      <div class="pack-tile-copy"><b>${escapeHtml(d.name)}</b>${d.club ? `<span>${escapeHtml(d.club)}</span>` : ''}<span>${escapeHtml(info.text)}</span></div>
      <button class="pack-open-btn" data-shop-deck="${d.id}" ${shopLoading ? 'disabled' : ''}>Содержимое и условия</button>
    </article>`;
  }

  async function loadShopDecks(category = shopCategory, page = shopPage) {
    const request = ++shopRequest;
    shopRetryPage = page;
    const changed = category !== shopCategory;
    shopCategory = category;
    shopLoading = true;
    shopError = '';
    ++poolRequest;
    deckPool = null; viewDeckId = ''; poolLoading = false; poolError = '';
    if (changed) { shopDecks = []; shopPage = 1; shopHasNext = false; }
    render(true);
    try {
      const result = await ReMangaRuntime.withDeadline(send('rh_list_shop_decks', { category, page }), 30000, 'Каталог не ответил за 30 секунд. Повторите загрузку.');
      if (request !== shopRequest) return;
      if (!Array.isArray(result?.decks)) throw new Error('Не удалось прочитать список колод.');
      shopDecks = result.decks;
      shopPage = result.page;
      shopHasNext = result.hasNext;
    } catch (error) {
      if (request === shopRequest) shopError = error?.message || String(error);
    } finally {
      if (request === shopRequest) { shopLoading = false; render(true, true); }
    }
  }

  async function loadShopPool(id) {
    if (!id) return;
    const request = ++poolRequest;
    viewDeckId = String(id); deckPool = null; poolError = ''; poolLoading = true;
    render(true);
    try {
      const result = await ReMangaRuntime.withDeadline(send('rh_deck_pool', { deckId: id }), 30000, 'Содержимое колоды не загрузилось. Попробуйте ещё раз.');
      if (request === poolRequest) deckPool = result;
    } catch (error) {
      if (request === poolRequest) poolError = error?.message || String(error);
    } finally {
      if (request === poolRequest) { poolLoading = false; render(true, true); }
    }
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
    if (d.notStarted) return { kind: 'soon', text: 'Скоро в продаже', buyable: false };
    if (d.expired) return { kind: 'expired', text: 'Продажа завершена', buyable: false };
    if (d.soldOut) return { kind: 'out', text: 'Распродано', buyable: false };
    if (d.canBeSold === false) return { kind: 'expired', text: 'Недоступна для покупки', buyable: false };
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

  const DECK_QTYS = [1, 10, 25, 50];
  function renderDeckBuy() {
    const d = shopDecks.find(x => Number(x.id) === Number(deckPool.id));
    const info = deckBuyInfo(d);
    const badge = `<span class="buy-badge buy-${info.kind}">${escapeHtml(info.text)}</span>`;
    const stockTxt = d && d.amount != null ? ` · осталось ${d.amount}` : '';
    // Мульти-покупка (x1/x10/x25/x50 + суммарная цена) — для колод за стандартную валюту (⚡, поле cost).
    const canMulti = info.buyable && Number(d?.cost) > 0 && Number(d?.shopItemId) > 0;
    const qty = DECK_QTYS.includes(deckBuyQty) ? deckBuyQty : 1;
    const maxStock = d?.amount != null ? Number(d.amount) : Infinity;
    const total = Number(d?.cost || 0) * qty;
    const qtyRow = canMulti ? `<div class="deck-qty">
      <span class="deck-qty-lbl">Купить:</span>
      ${DECK_QTYS.map(n => `<button type="button" class="deck-qty-btn ${n === qty ? 'active' : ''}" data-deck-qty="${n}" ${(n > maxStock || deckBuying) ? 'disabled' : ''}>×${n}</button>`).join('')}
      <span class="deck-qty-total">= <b>${total.toLocaleString('ru-RU')}</b> ⚡</span>
    </div>` : '';
    const buyLabel = deckBuying ? 'Покупаю…' : (canMulti ? `Купить ×${qty} за ${total.toLocaleString('ru-RU')} ⚡` : (info.members ? 'Купить (нужна подписка)' : 'Купить пак'));
    return `
      <div class="deck-buy">${badge}${stockTxt ? `<span class="buy-stock">${stockTxt}</span>` : ''}</div>
      ${qtyRow}
      <div class="deck-buy-actions">
        <button class="primary buy-btn" data-action="deck-buy" data-deck-id="${deckPool.id}" ${(info.buyable && !deckBuying) ? '' : 'disabled'}>${buyLabel}</button>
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

  // A series is strictly sequential: the next instance is opened only after
  // the user has chosen and the server has confirmed the previous card.
  async function startPackOpening(deckId, quantity = 1, expectedOwner = myUserId) {
    if(openingPackId)return;
    const count=Number(quantity),owner=Number(expectedOwner),id=Number(deckId);
    if(!Number.isSafeInteger(count)||count<1||count>100||!owner||!id)return;
    openingPackId=String(id);render(true);
    let completed=0;
    try {
      if(typeof window.SMBP?.showDeckChoiceModal!=='function')throw Error('Модуль выбора карт ещё не загрузился. Обнови страницу.');
      if(Number(await getMyUserId(true))!==owner)throw Error('Аккаунт изменился — открытие остановлено.');
      const pack=state.packs?.find(p=>Number(p.id)===id);
      if(Number(state.packsAccountId)!==owner || !pack || Number(pack.count)<count)throw Error('Недостаточно колод в этом аккаунте. Обнови список.');
      const scope=globalThis.ReMangaApi?.documentToken?.();
      for(let index=0;index<count;index++) {
        if(Number(myUserId)!==owner || globalThis.ReMangaApi?.documentToken?.()!==scope)throw Error('Аккаунт изменился — серия остановлена.');
        // Do not rebuild the inventory between the reply and mounting choices.
        state=await send('rh_open_pack',{deckId:id,accountId:owner});
        if(Number(state.pendingPack?.accountId)!==owner || Number(state.pendingPack?.deckId)!==id || globalThis.ReMangaApi?.documentToken?.()!==scope)throw Error('Сервер вернул выбор для другого аккаунта или колоды.');
        if(!await openSmbpPackModal({index:index+1,total:count}))break;
        completed++;
      }
      if(count>1)guildToast(`Получено карт: ${completed} из ${count}${state.pendingPack ? '. Выбор текущей карты сохранён.' : ''}`,true);
    } catch(error) {
      showError(error);guildToast(String(error?.message||error),false);
    } finally {openingPackId='';render(true);}
  }

  function syncOpenPackChoices() {
    const pending=state?.pendingPack;
    const overlay=document.querySelector('.smbp-deck-overlay[data-rh-pack-instance]');
    if(!overlay || Number(overlay.dataset.rhPackInstance)!==Number(pending?.deckInstanceId) || Number(pending?.accountId)!==Number(myUserId))return;
    for(const button of overlay.querySelectorAll('[data-card-id]')) {
      const card=pending.cards?.find(c=>Number(c.id)===Number(button.dataset.cardId));if(!card)continue;
      const label=button.querySelector('.smbp-deck-copy strong'),subtitle=button.querySelector('.smbp-deck-copy>span'),ownership=button.querySelector('.smbp-deck-copy small');
      if(label)label.textContent=card.label||card.name||'Карта';if(subtitle)subtitle.textContent=card.subtitle||card.title||'';
      if(ownership)ownership.textContent=card.owned===true?'Уже есть':card.owned===false?'Новая для коллекции':'Наличие не проверено';
      const image=button.querySelector('img');if(image&&card.image&&image.getAttribute('src')!==card.image)image.src=card.image;
    }
  }

  async function openSmbpPackModal(series = {}) {
    const pending=state?.pendingPack,SMBP=window.SMBP;
    if(!pending?.cards?.length || typeof SMBP?.showDeckChoiceModal!=='function')return false;
    const premium=pending.premiumAvailable===true;
    const cards=pending.cards.map(c=>({id:Number(c.id),canChoose:!c.premium||premium,imageUrl:c.image||'',label:c.label||c.name||'Карта',rankLabel:c.rankLabel||c.rank||'?',ownershipLabel:c.owned===true?'Уже есть':c.owned===false?'Новая для коллекции':'Наличие не проверено',premiumSlot:Boolean(c.premium),subtitle:c.subtitle||c.title||'',titleName:c.title||''}));
    const owner=Number(pending.accountId),scope=globalThis.ReMangaApi?.documentToken?.();
    let overlay;
    try {
      const promise=SMBP.showDeckChoiceModal({cards,deckName:(pending.deckName||'Открытый пак')+(series.total>1?` · ${series.index}/${series.total}`:''),premiumAvailable:premium});
      overlay=document.querySelector('.smbp-deck-overlay');
      if(overlay){overlay.dataset.rhPackInstance=String(pending.deckInstanceId);document.documentElement.appendChild(overlay);syncOpenPackChoices();}
      let chosen;
      try{chosen=await promise;}catch(_cancelled){return false;}
      const cardId=Number(chosen?.id||0);if(!cardId)return false;
      if(Number(myUserId)!==owner || globalThis.ReMangaApi?.documentToken?.()!==scope)throw Error('Аккаунт изменился — выбор карты сохранён.');
      selectedPackCardId=cardId;
      state=await send('rh_choose_pack_card',{cardId});
      return true;
    } finally {overlay?.remove();}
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
                      <small>${card.owned === true ? 'Уже есть' : card.owned === false ? 'Новая для коллекции' : 'Наличие не проверено'}</small>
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
    const fresh = unreadCardDrops();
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

  function clearCardNoticeTimer() {
    if (!cardNoticeTimer) return;
    clearTimeout(cardNoticeTimer);
    cardNoticeTimer = null;
  }

  function dismissCardDropNotice() {
    const ids = cardNoticeKey ? [cardNoticeKey] : [];
    ids.forEach(id => localDismissedNotices.add(id));
    if (ids.length) send('rh_dismiss_card_notice', { ids }).catch(() => {});
    cardNoticeExpanded = false;
    cardNoticeKey = '';
    cardNoticeRenderKey = '';
    clearCardNoticeTimer();
    document.getElementById('rh-card-drop-notice')?.remove();
    syncCardDropNotice();
  }

  function cardDropNoticeId(card) {
    return `${card.accountId || ''}:${card.notificationUuid || `${card.time}:${card.cardId || card.id}:${card.source || ''}`}`;
  }

  function unreadCardDrops() {
    const dismissed = new Set([...(state?.dismissedCardNotices || []), ...localDismissedNotices]);
    return (state?.stats?.cardDropLog || []).filter(card =>
      (!card.accountId || !state.notificationAccountId || card.accountId === state.notificationAccountId) &&
      (card.notificationUuid || Number(card.time || 0) > dismissedDropTime) && !dismissed.has(cardDropNoticeId(card)));
  }

  function dismissAllCardDrops() {
    const ids = unreadCardDrops().map(cardDropNoticeId);
    ids.forEach(id => localDismissedNotices.add(id));
    if (ids.length) send('rh_dismiss_card_notice', { ids }).catch(() => {});
    dismissedDropTime = latestDropTime();
    syncCardDropNotice();
  }

  function plainCardDescription(value) {
    return String(value || '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
      .replace(/\s+/g, ' ').trim().slice(0, 360);
  }

  function cardNoticeMedia(card, cls = 'cover') {
    const src = mediaUrl(card?.image || '');
    if (!src) return `<div class="${cls} empty-cover">?</div>`;
    if (isVideoUrl(src)) return `<video class="${cls}" src="${escapeAttr(src)}" autoplay muted loop playsinline></video>`;
    return `<img class="${cls}" src="${escapeAttr(src)}" alt="" loading="eager">`;
  }

  function syncCardDropNotice() {
    const fresh = unreadCardDrops();
    const existing = document.getElementById('rh-card-drop-notice');
    if (!fresh.length) {
      existing?.remove();
      cardNoticeExpanded = false;
      cardNoticeKey = '';
      cardNoticeRenderKey = '';
      clearCardNoticeTimer();
      return;
    }
    if (cardNoticeKey && !fresh.some(card => cardDropNoticeId(card) === cardNoticeKey)) cardNoticeExpanded = false;
    // Keep the visible receipt pinned when newer cards arrive.
    const card = fresh.find(item => cardDropNoticeId(item) === cardNoticeKey) || fresh[0];
    const theme = activeHelperTheme();
    const nextRenderKey = JSON.stringify([
      theme, cardNoticeExpanded, fresh.length, cardDropNoticeId(card), Number(card.time || 0), Number(card.cardId || card.id || 0),
      card.name || '', card.title || '', card.image || '', card.rank || '', card.score || 0,
      card.owners || 0, card.issued || 0, card.wishes || 0, card.exchange || 0, card.description || ''
    ]);
    // Background polling runs every few seconds. Replacing shadowRoot.innerHTML for an
    // unchanged notification restarted its entrance animation and made the toast jerk.
    if (existing && cardNoticeRenderKey === nextRenderKey) return;
    cardNoticeRenderKey = nextRenderKey;
    let host = existing;
    if (!host) {
      host = document.createElement('div');
      host.id = 'rh-card-drop-notice';
      host.setAttribute('popover', 'manual');
      document.documentElement.appendChild(host);
      host.attachShadow({ mode: 'open' });
    }
    const sh = host.shadowRoot;
    const wasExpanded = Boolean(sh.querySelector('[data-overlay]'));
    const previousScrollTop = sh.querySelector('.modal')?.scrollTop || 0;
    const desc = plainCardDescription(card.description);
    const stats = [
      ['♥ Лайки', card.score], ['Владельцы', card.owners], ['Выпущено', card.issued],
      ['Хотят', card.wishes], ['Обменивают', card.exchange]
    ];
    sh.innerHTML = `<style>
      :host{all:initial;position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;overflow:visible;background:transparent;pointer-events:none;z-index:2147483647;--a:#818cf8;--b:#c084fc;--bg:#101421;--panel:#171d2d;--line:rgba(148,163,184,.2);--text:#f7f8ff;--muted:#aeb8cc;font-family:"Exo 2","Inter",system-ui,sans-serif}
      :host::backdrop{background:transparent;pointer-events:none}.toast,.overlay{pointer-events:auto}
      :host(.light),:host([data-theme="light"]){--a:#2563eb;--b:#7c3aed;--bg:#f3f6fb;--panel:#fff;--line:rgba(30,64,175,.17);--text:#172033;--muted:#64748b;color-scheme:light}
      :host(.black),:host([data-theme="black"]){--a:#e5e7eb;--b:#64748b;--bg:#070707;--panel:#141414;--line:rgba(255,255,255,.14);color-scheme:dark}
      :host(.aurora),:host([data-theme="aurora"]){--a:#06b6d4;--b:#a855f7;--bg:#0c1324;--panel:#15213a;--line:rgba(103,232,249,.22);color-scheme:dark}
      :host(.midnight),:host([data-theme="midnight"]){--a:#818cf8;--b:#c084fc;--bg:#101421;--panel:#171d2d;--line:rgba(129,140,248,.22);color-scheme:dark}
      :host(.forest),:host([data-theme="forest"]){--a:#a6d49c;--b:#d5c194;--bg:#101c18;--panel:#1b2c25;--line:rgba(189,214,187,.18);--text:#e6efe4;--muted:#9eb1a4;color-scheme:dark}
      *{box-sizing:border-box}.toast{position:fixed;right:22px;bottom:96px;z-index:2147483200;width:min(430px,calc(100vw - 28px));display:grid;grid-template-columns:82px 1fr 32px;gap:14px;align-items:center;padding:14px;border:1px solid var(--line);border-radius:19px;background:linear-gradient(135deg,color-mix(in srgb,var(--a) 16%,var(--panel)),var(--panel));color:var(--text);box-shadow:0 20px 60px rgba(0,0,0,.55),0 0 24px color-mix(in srgb,var(--a) 24%,transparent);cursor:pointer;animation:come .24s ease-out}
      @keyframes come{from{opacity:0;transform:translateX(28px)}to{opacity:1;transform:none}}.thumb{width:82px;height:116px;border-radius:12px;object-fit:cover;background:#0b0d14}.copy{min-width:0}.ey{font-size:11px;font-weight:900;letter-spacing:.12em;text-transform:uppercase;color:var(--b)}.copy b{display:block;margin:5px 0 3px;font-size:17px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.copy span{display:block;font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.copy small{display:block;margin-top:8px;font-size:12px;color:var(--muted)}.x{align-self:start;border:1px solid var(--line);background:color-mix(in srgb,var(--text) 7%,transparent);color:var(--muted);width:32px;height:32px;border-radius:10px;font-size:19px;cursor:pointer}.x:hover{color:var(--text);background:color-mix(in srgb,var(--a) 14%,transparent)}
      .overlay{position:fixed;inset:0;z-index:2147483210;display:flex;align-items:center;justify-content:center;padding:28px;background:rgba(5,7,12,.82);backdrop-filter:blur(16px)}
      .modal{position:relative;width:min(1120px,calc(100vw - 56px));max-height:calc(100vh - 56px);overflow:auto;border:1px solid color-mix(in srgb,var(--a) 42%,var(--line));border-radius:30px;background:radial-gradient(circle at 92% -8%,color-mix(in srgb,var(--a) 24%,transparent),transparent 34%),radial-gradient(circle at 0% 100%,color-mix(in srgb,var(--b) 12%,transparent),transparent 36%),var(--bg);color:var(--text);box-shadow:0 36px 110px rgba(0,0,0,.72),0 0 0 1px rgba(255,255,255,.035) inset;padding:30px}
      .modal::before{content:"";position:absolute;inset:0;pointer-events:none;border-radius:inherit;background:linear-gradient(115deg,rgba(255,255,255,.07),transparent 24%,transparent 72%,color-mix(in srgb,var(--a) 9%,transparent));opacity:.7}
      .mh,.body{position:relative;z-index:1}.mh{display:flex;justify-content:space-between;gap:16px;align-items:start;padding:0 4px}.mh h2{font-size:clamp(25px,3vw,34px);letter-spacing:-.025em;line-height:1.12;margin:0}.mh p{font-size:14px;color:var(--muted);margin:8px 0 0}.body{display:grid;grid-template-columns:minmax(300px,390px) minmax(0,1fr);gap:34px;margin-top:28px;align-items:start}.body>div:first-child{padding:13px;border:1px solid color-mix(in srgb,var(--a) 34%,var(--line));border-radius:25px;background:linear-gradient(145deg,color-mix(in srgb,var(--a) 13%,var(--panel)),color-mix(in srgb,var(--text) 3%,var(--panel)));box-shadow:0 18px 46px rgba(0,0,0,.3),0 0 32px color-mix(in srgb,var(--a) 12%,transparent)}.body>div:nth-child(2){min-width:0;padding:4px 0}.cover{display:block;width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:17px;background:#0b0d14;border:1px solid rgba(255,255,255,.12);box-shadow:0 16px 34px rgba(0,0,0,.48)}.empty-cover{display:flex;align-items:center;justify-content:center;font-size:44px;color:var(--muted)}.rank{display:inline-flex;margin:0 0 18px;padding:8px 14px;border-radius:999px;background:linear-gradient(135deg,color-mix(in srgb,var(--a) 38%,transparent),color-mix(in srgb,var(--b) 24%,transparent));border:1px solid color-mix(in srgb,var(--a) 58%,var(--line));font-size:12px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;box-shadow:0 8px 22px color-mix(in srgb,var(--a) 18%,transparent)}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.stat{min-height:70px;padding:13px 14px;border:1px solid var(--line);border-radius:15px;background:linear-gradient(145deg,color-mix(in srgb,var(--text) 7%,transparent),color-mix(in srgb,var(--text) 2%,transparent));box-shadow:0 8px 18px rgba(0,0,0,.12)}.stat span{display:block;color:var(--muted);font-size:10px;text-transform:uppercase;letter-spacing:.06em}.stat b{display:block;margin-top:7px;font-size:21px;line-height:1}.desc{margin-top:18px;padding:15px 16px;border-left:3px solid var(--a);border-radius:0 13px 13px 0;background:color-mix(in srgb,var(--a) 8%,transparent);color:var(--text);font-size:14px;line-height:1.6}.author{margin-top:18px;color:var(--muted);font-size:13px}.author b{color:var(--text)}.actions{display:flex;gap:10px;align-items:center;margin-top:24px;padding-top:18px;border-top:1px solid var(--line)}.actions a,.actions button{border:1px solid var(--line);border-radius:13px;padding:12px 17px;background:color-mix(in srgb,var(--text) 7%,transparent);color:var(--text);font:800 13px/1 inherit;text-decoration:none;cursor:pointer;transition:transform .16s ease,box-shadow .16s ease,background .16s ease}.actions a:hover,.actions button:hover{transform:translateY(-1px);box-shadow:0 8px 20px rgba(0,0,0,.2)}.actions a{color:#fff;background:linear-gradient(135deg,var(--a),var(--b));border:0;box-shadow:0 8px 22px color-mix(in srgb,var(--a) 22%,transparent)}.more{font-size:11px;color:var(--muted);text-align:center;margin-top:6px}@media(max-width:720px){.toast{right:14px;bottom:86px}.overlay{padding:14px}.modal{width:min(100%,520px);max-height:calc(100vh - 28px);padding:20px;border-radius:24px}.body{grid-template-columns:1fr;gap:22px;margin-top:22px}.body>div:first-child{max-width:310px;width:100%;margin:0 auto}.cover{max-width:100%;margin:auto}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.actions{flex-wrap:wrap}.actions a,.actions button{flex:1;text-align:center;min-width:130px}}
      /* Expanded card receipt: compact gallery layout with clearer hierarchy. */
      .modal{width:min(980px,calc(100vw - 48px));padding:26px;border-radius:26px}
      .mh{align-items:center;padding:0 2px}
      .mh h2{font-size:clamp(27px,3vw,36px);letter-spacing:-.04em}
      .mh p{margin-top:5px}
      .body{grid-template-columns:minmax(260px,330px) minmax(0,1fr);gap:30px;margin-top:22px;align-items:stretch}
      .body>div:first-child.art-panel{display:flex;align-items:center;justify-content:center;min-height:0;padding:10px;border-radius:21px;background:linear-gradient(160deg,color-mix(in srgb,var(--a) 20%,var(--panel)),color-mix(in srgb,var(--panel) 90%,#050914));border-color:color-mix(in srgb,var(--a) 42%,var(--line));box-shadow:0 20px 48px rgba(0,0,0,.34)}
      .art-panel .cover{width:100%;height:auto;max-height:min(66vh,510px);aspect-ratio:2/3;object-fit:cover;border-radius:14px}
      .body>div:nth-child(2).detail-panel{display:flex;flex-direction:column;min-width:0;padding:2px 0}
      .detail-kicker{font-size:10px;font-weight:900;letter-spacing:.14em;color:var(--b);text-transform:uppercase;margin:1px 0 14px}
      .detail-rank{display:flex;align-items:center;gap:8px;margin-bottom:16px}
      .detail-rank .rank{margin:0;padding:7px 12px;font-size:11px;letter-spacing:.05em}
      .detail-rank span:last-child{font-size:11px;color:var(--muted);font-weight:700}
      .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .stat{position:relative;min-height:78px;padding:14px 15px;border-radius:16px;background:linear-gradient(145deg,color-mix(in srgb,var(--a) 10%,var(--panel)),color-mix(in srgb,var(--panel) 93%,transparent));border-color:color-mix(in srgb,var(--a) 22%,var(--line));box-shadow:0 8px 22px rgba(0,0,0,.12);transition:transform .16s ease,border-color .16s ease}
      .stat:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--a) 52%,var(--line))}
      .stat span{font-size:10px;letter-spacing:.09em;font-weight:800}
      .stat b{margin-top:9px;font-size:24px;letter-spacing:-.03em}
      .stat:first-child{background:linear-gradient(135deg,color-mix(in srgb,var(--a) 25%,var(--panel)),color-mix(in srgb,var(--b) 15%,var(--panel)));border-color:color-mix(in srgb,var(--a) 45%,var(--line))}
      .stat:first-child b{font-size:28px}
      .stat:last-child:nth-child(odd){grid-column:1/-1}
      .desc{margin-top:14px}
      .author{margin-top:16px;padding:12px 14px;border:1px solid var(--line);border-radius:13px;background:color-mix(in srgb,var(--text) 3%,transparent)}
      .actions{margin-top:auto;padding-top:18px}
      .actions a,.actions button{min-height:42px;border-radius:12px;padding:12px 17px}
      .actions button{background:color-mix(in srgb,var(--text) 6%,transparent)}
      @media(max-width:720px){.modal{width:min(100%,540px);padding:18px;border-radius:22px}.body{grid-template-columns:1fr;gap:18px;margin-top:18px}.body>div:first-child.art-panel{width:min(100%,270px);margin:0 auto;padding:8px}.art-panel .cover{max-height:42vh}.body>div:nth-child(2).detail-panel{padding:0}.detail-kicker{margin-bottom:10px}.detail-rank{margin-bottom:12px}.stat{min-height:68px;padding:11px 12px}.stat b{font-size:21px}.stat:first-child b{font-size:24px}.actions{margin-top:16px;padding-top:14px}}
    </style>
    ${cardNoticeExpanded
      ? `<div class="overlay" data-overlay tabindex="-1"><div class="modal" role="dialog" aria-modal="true" aria-label="Карточка ${escapeAttr(card.name || 'Карта')}">
          <div class="mh"><div><h2>${escapeHtml(card.name || 'Карта')}</h2><p>${escapeHtml(card.title || 'Коллекционная карточка')}</p></div><button class="x" data-dismiss aria-label="Закрыть">×</button></div>
          <div class="body">
            <div class="art-panel">${cardNoticeMedia(card, 'cover')}</div>
            <div class="detail-panel">
              <div class="detail-kicker">Коллекционная карта</div>
              <div class="detail-rank">${card.rank ? `<span class="rank">Ранг ${escapeHtml(card.rank)}</span>` : ''}<span>Статистика сообщества</span></div>
              <div class="grid">${stats.map(([label,value]) => `<div class="stat"><span>${label}</span><b>${Number(value || 0).toLocaleString('ru-RU')}</b></div>`).join('')}</div>
              ${desc ? `<div class="desc">${escapeHtml(desc)}</div>` : ''}
              ${card.author ? `<div class="author">Автор карточки <b>${escapeHtml(card.author)}</b></div>` : ''}
              <div class="actions">${card.cardId ? `<a data-card-link href="${escapeAttr(location.origin + '/card/' + card.cardId)}" target="_blank" rel="noopener">Открыть карточку ↗</a>` : ''}<button data-done>Готово</button></div>
            </div>
          </div>
        </div></div>`
      : `<div class="toast" data-open role="button" tabindex="0" aria-live="polite" aria-label="Открыть выпавшую карту">
          ${cardNoticeMedia(card, 'thumb')}
          <div class="copy"><span class="ey">Выпала карта${fresh.length > 1 ? ` · ещё ${fresh.length - 1}` : ''}</span><b>${escapeHtml(card.name || 'Новая карта')}</b><span>${escapeHtml(card.title || '')}</span><small>Нажми для подробностей · закроется автоматически</small></div>
          <button class="x" data-dismiss aria-label="Скрыть уведомление">×</button>
        </div>`}`;
    sh.host.className = `card-notice-host ${theme}`;
    sh.host.dataset.theme = theme;
    // A larger z-index cannot cover another browser top-layer window. Put the
    // entire shadow host there and raise it when the user opens the details.
    try {
      if (typeof host.showPopover !== 'function') throw Error('Popover unavailable');
      if (cardNoticeExpanded && !wasExpanded && host.matches(':popover-open')) host.hidePopover();
      if (!host.matches(':popover-open')) host.showPopover();
    } catch (_) {
      host.removeAttribute('popover');
      document.documentElement.appendChild(host);
    }
    const renderedModal = sh.querySelector('.modal');
    if (renderedModal) renderedModal.scrollTop = previousScrollTop;
    sh.querySelector('[data-open]')?.addEventListener('click', event => {
      if (event.target.closest('[data-dismiss]')) return;
      cardNoticeExpanded = true;
      cardNoticeRenderKey = '';
      clearCardNoticeTimer();
      syncCardDropNotice();
    });
    sh.querySelector('[data-open]')?.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      cardNoticeExpanded = true;
      cardNoticeRenderKey = '';
      clearCardNoticeTimer();
      syncCardDropNotice();
    });
    sh.querySelector('[data-dismiss]')?.addEventListener('click', event => {
      event.stopPropagation();
      dismissCardDropNotice();
    });
    sh.querySelector('[data-done]')?.addEventListener('click', dismissCardDropNotice);
    sh.querySelector('[data-card-link]')?.addEventListener('click', dismissCardDropNotice);
    const noticeOverlay = sh.querySelector('[data-overlay]');
    noticeOverlay?.addEventListener('click', event => {
      if (event.target === event.currentTarget) dismissCardDropNotice();
    });
    noticeOverlay?.addEventListener('keydown', event => {
      if (event.key === 'Escape') dismissCardDropNotice();
    });
    noticeOverlay?.focus({ preventScroll: true });
    const nextNoticeKey = cardDropNoticeId(card);
    if (!cardNoticeExpanded && cardNoticeKey !== nextNoticeKey) {
      cardNoticeKey = nextNoticeKey;
      clearCardNoticeTimer();
      cardNoticeTimer = setTimeout(dismissCardDropNotice, 15000);
    }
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
        <div class="section-head"><div><h3>Закрытые профили</h3><p>Работает всегда: на любом закрытом профиле (<code>/user/id</code>) под кнопкой «Вернуться назад» появляется <b>«Показать профиль»</b> — статистика из API ReManga, локально у тебя.</p></div></div>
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
    applyViewPrivate();
    applyGuildCard();
    applyProfileOnline();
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

  // ===== Просмотр закрытых профилей (всегда активно) =====
  // Закрытый профиль (is_private:true) сервер помечает флагом, а КОНТЕНТ прячет только фронтенд
  // («Это закрытый аккаунт»). API /api/v2/users/{id}/ при этом отдаёт все данные (200). Поэтому под
  // кнопкой «Вернуться назад» добавляем «Показать профиль»; по клику — прячем стену и рисуем статы
  // в стиле сайта (данные из API, локально).
  function vpNum(n) { return Number(n || 0).toLocaleString('ru-RU'); }
  function vpLastSeen(iso) {
    const d = new Date(iso); if (isNaN(d)) return '';
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 3600) return `${Math.max(1, Math.floor(diff / 60))} мин назад`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} ч назад`;
    if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} дн назад`;
    return d.toLocaleDateString('ru-RU');
  }
  function vpIcon(name, size = 18) {
    const P = {
      views: '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z"/><circle cx="12" cy="12" r="3"/>',
      likes: '<path d="M20.8 5.6a5.4 5.4 0 0 0-7.7 0L12 6.7l-1.1-1.1a5.4 5.4 0 1 0-7.7 7.6L12 22l8.8-8.8a5.4 5.4 0 0 0 0-7.6Z"/>',
      friends: '<circle cx="9" cy="7" r="4"/><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M22 21v-2a4 4 0 0 0-3-3.9"/>',
      posts: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/>',
      comments: '<path d="M21 11.5a8.4 8.4 0 0 1-9 8 9 9 0 0 1-4-1l-5 1 1-4a8.4 8.4 0 0 1-1-4 8.5 8.5 0 0 1 8-8 8.4 8.4 0 0 1 10 8Z"/>',
      chapters: '<path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>',
      cards: '<rect x="3" y="5" width="13" height="16" rx="2"/><path d="M8 5V3h13v16h-2"/>',
      subs: '<path d="M12 2.5l2.9 5.9 6.6 1-4.8 4.6 1.1 6.5L12 17.9 6.2 20.5l1.1-6.5L2.5 9.4l6.6-1z"/>',
      gender: '<circle cx="10" cy="14" r="5.5"/><path d="M14 10l6-6M20 4h-5M20 4v5"/>',
      calendar: '<rect x="3" y="4.5" width="18" height="17" rx="2.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>'
    };
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
  }
  // Медиа-URL: часть путей приходит с /media/ и ведущим «/», часть (аватары клубов) — без.
  function vpMedia(p) {
    if (!p) return '';
    if (/^https?:/.test(p)) return p;
    return location.origin + (p.startsWith('/') ? p : '/media/' + p);
  }
  // Аватар (может быть .webm → рендерим <video>, иначе <img>).
  function vpAvatar(avatar, size, preferHigh = false) {
    const url = vpMedia(preferHigh ? (avatar?.high || avatar?.mid || avatar?.low) : (avatar?.mid || avatar?.high || avatar?.low));
    if (!url) return `<span class="g-avatar-empty" style="width:${size}px;height:${size}px;border-radius:50%;background:#27272a;flex:none;display:inline-block;"></span>`;
    if (/\.webm($|\?)/i.test(url)) return `<video src="${escapeHtml(url)}" autoplay muted loop playsinline style="width:${size}px;height:${size}px;border-radius:50%;object-fit:cover;background:#27272a;flex:none;"></video>`;
    return `<img src="${escapeHtml(url)}" alt="" loading="lazy" style="width:${size}px;height:${size}px;border-radius:50%;object-fit:cover;background:#27272a;flex:none;" onerror="this.style.visibility='hidden'">`;
  }
  function vpAvatarFrame(frame) {
    const url = vpMedia(frame?.high || frame?.mid || frame?.low);
    if (!url) return '';
    if (/\.webm($|\?)/i.test(url)) return `<video class="g-avatar-frame" src="${escapeHtml(url)}" autoplay muted loop playsinline></video>`;
    return `<img class="g-avatar-frame" src="${escapeHtml(url)}" alt="" loading="lazy" onerror="this.remove()">`;
  }
  // Обёртка секции на тех же классах и размерах, что использует обычный профиль ReManga.
  function vpSection(title, inner, extraClass = '', action = '') {
    return `<section class="rh-vp-section ${extraClass} cs-section cs-rewards-section flex flex-col gap-3 rounded-md p-4 border-border border dark:border-1 bg-card dark:bg-card space-y-lg h-full w-full overflow-hidden">
        <div class="rh-vp-section-head">
          <h3 class="rh-vp-section-title cs-text text-lg leading-lg font-semibold text-foreground">${title}</h3>
          ${action}
        </div>
        <div class="rh-vp-section-body">${inner}</div>
      </section>`;
  }
  // Обложка карты: часть карт (RE/S) — анимированные .webm → рендерим <video>, иначе <img>.
  function vpCover(cover) {
    const urls = [cover?.mid, cover?.high, cover?.low].filter(Boolean).map(vpMedia);
    const st = 'width:100%;height:100%;object-fit:cover;display:block;';
    const img = urls.find(u => !/\.webm($|\?)/i.test(u));
    if (img) return `<img src="${escapeHtml(img)}" alt="" loading="lazy" style="${st}" onerror="this.style.visibility='hidden'">`;
    const vid = urls.find(u => /\.webm($|\?)/i.test(u));
    if (vid) return `<video src="${escapeHtml(vid)}" autoplay muted loop playsinline style="${st}"></video>`;
    return '';
  }
  function vpCardsSection(cards, title = 'Карты', source = 'inventory') {
    if (!cards || !cards.length) return '';
    const cells = cards.slice(0, 120).map((it, i) => {
      const c = it.card || it;
      const rank = String(c.rank || '').replace('rank_', '').toUpperCase();
      const stack = Number(it.stack_count || 0) > 1
        ? `<span style="position:absolute;top:5px;right:6px;background:rgba(0,0,0,.72);color:#fff;font-size:11px;font-weight:700;border-radius:6px;padding:2px 6px;">×${it.stack_count}</span>` : '';
      return `<div data-vp-card="${i}" data-vp-card-source="${source}" title="${escapeHtml(c.character?.name || c.title?.main_name || '')}" style="position:relative;aspect-ratio:2/3;border-radius:12px;overflow:hidden;background:#0f1013;border:1px solid #27272a;cursor:pointer;">
          ${vpCover(c.cover)}
          <span style="position:absolute;bottom:5px;left:6px;font-size:12px;font-weight:800;color:#fff;text-shadow:0 1px 3px #000;">${escapeHtml(rank)}</span>${stack}</div>`;
    }).join('');
    return vpSection(`${escapeHtml(title)} <span class="rh-vp-count">${cards.length}</span>`,
      `<div class="rh-vp-card-grid">${cells}</div>`, source === 'favorites' ? 'rh-vp-showcase' : '');
  }
  function vpFmtK(n) {
    n = Number(n || 0);
    if (n >= 1000000) return (n / 1000000).toFixed(2).replace(/\.?0+$/, '') + 'M';
    if (n >= 1000) return (n / 1000).toFixed(2).replace(/\.?0+$/, '') + 'K';
    return String(n);
  }
  // Модалка карты (как на сайте): увеличенная обложка + «Коллекционная карточка», ♥, Хочу/Обменяю/Владельцы, Автор.
  function vpFmtDate(iso) {
    const d = new Date(iso); if (isNaN(d)) return '—';
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  }
  function vpSexLabel(s) { return Number(s) === 1 ? 'мужской' : Number(s) === 2 ? 'женский' : 'не указан'; }
  // Модалка «Дополнительная статистика» — как на обычном профиле (кнопка «Больше»): Подписчики/Пол/Карты/Зарегистрирован.
  function vpShowStatsModal(u) {
    if (!u) return;
    document.querySelectorAll('.rh-vp-modal').forEach(n => n.remove());
    const row = (ic, label, value) => `<div style="display:flex;align-items:center;gap:12px;padding:12px 2px;border-bottom:1px solid #24252a;">
        <span style="color:#8b8f98;display:flex;flex:none;">${vpIcon(ic)}</span>
        <span style="color:#9ca3af;font-size:14px;flex:1;">${label}</span>
        <b style="color:#fff;font-size:15px;font-weight:700;">${value}</b></div>`;
    const overlay = document.createElement('div');
    overlay.className = 'rh-vp-modal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;';
    overlay.innerHTML = `
      <div style="position:relative;max-width:440px;width:100%;font-family:inherit;">
        <div style="padding:24px 24px 12px;background:#16171b;border:1px solid #27272a;border-radius:20px;">
          <div style="font-size:19px;font-weight:800;color:#fff;text-align:center;margin-bottom:14px;">Дополнительная статистика</div>
          ${row('friends', 'Подписчики', vpNum(u.count_subscribers))}
          ${row('gender', 'Пол', vpSexLabel(u.sex))}
          ${row('cards', 'Карты', vpNum(u.count_cards))}
          ${row('calendar', 'Зарегистрирован', vpFmtDate(u.date_joined))}
        </div>
        <button class="rh-vp-modal-x" aria-label="Закрыть" style="position:absolute;top:-6px;right:-6px;width:34px;height:34px;border-radius:50%;border:none;background:#2b2c31;color:#fff;font-size:18px;line-height:1;cursor:pointer;z-index:3;box-shadow:0 2px 8px rgba(0,0,0,.5);">×</button>
      </div>`;
    const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('.rh-vp-modal-x').addEventListener('click', close);
    document.addEventListener('keydown', esc);
    document.documentElement.appendChild(overlay);
  }

  function vpShowCardModal(card) {
    document.querySelectorAll('.rh-vp-modal').forEach(n => n.remove());
    const rank = String(card.rank || '').replace('rank_', '').toUpperCase();
    const name = card.character?.name || card.title?.main_name || '';
    const modalTheme = activeHelperTheme();
    const lightModal = modalTheme === 'light';
    const modalBg = lightModal ? '#ffffff' : (modalTheme === 'black' ? '#101010' : modalTheme === 'aurora' ? '#111d35' : '#161b2b');
    const modalText = lightModal ? '#172033' : '#ffffff';
    const modalMuted = lightModal ? '#64748b' : '#cbd5e1';
    const modalPill = lightModal ? '#e9eef7' : (modalTheme === 'black' ? '#252525' : '#272d43');
    const modalLine = lightModal ? 'rgba(30,64,175,.16)' : 'rgba(148,163,184,.2)';
    const pillCss = strong => `background:${modalPill};color:${strong ? modalText : modalMuted};border:1px solid ${modalLine};border-radius:9999px;padding:9px 17px;font-size:14px;font-weight:${strong ? 700 : 500};white-space:nowrap;`;
    const pill = (t, strong) => `<span style="${pillCss(strong)}">${t}</span>`;
    // Хочу/Обменяю — кнопки (добавляют карту в твой вишлист, wish_type 1/2), с ховером.
    const wishBtn = (t, wt) => `<button class="rh-vp-wish" data-wt="${wt}" style="${pillCss(false)}border:none;cursor:pointer;">${t}</button>`;
    // Автор — ссылка на профиль автора.
    const authorPill = card.author?.username
      ? (card.author.id
        ? `<a href="${escapeHtml(location.origin + '/user/' + card.author.id)}" target="_blank" rel="noopener" style="${pillCss(false)}text-decoration:none;">Автор: ${escapeHtml(card.author.username)}</a>`
        : pill('Автор: ' + escapeHtml(card.author.username)))
      : '';
    const overlay = document.createElement('div');
    overlay.className = 'rh-vp-modal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;';
    overlay.innerHTML = `
      <div style="position:relative;max-width:760px;width:100%;font-family:inherit;max-height:calc(100vh - 32px);overflow:auto;padding:8px;">
        <div style="width:min(380px,72vw);margin:0 auto;position:relative;z-index:2;border-radius:18px;overflow:hidden;aspect-ratio:2/3;filter:drop-shadow(0 18px 42px rgba(0,0,0,.62));">${vpCover(card.cover)}</div>
        <div style="margin-top:-70px;padding:92px 32px 30px;background:${modalBg};border:1px solid ${modalLine};border-radius:24px;text-align:center;">
          <div style="font-size:23px;font-weight:800;color:${modalText};">Коллекционная карточка</div>
          ${name ? `<div style="color:${modalMuted};font-size:17px;margin-top:6px;">${escapeHtml(name)}</div>` : ''}
          <div style="display:flex;justify-content:center;gap:8px;margin-top:14px;flex-wrap:wrap;">
            ${pill('♥ ' + vpFmtK(card.score), true)}${rank ? pill('Ранг ' + escapeHtml(rank), true) : ''}
          </div>
          <div style="display:flex;justify-content:center;gap:8px;margin-top:10px;flex-wrap:wrap;">
            ${wishBtn('Хочу ' + vpFmtK(card.count_wishes), 1)}${wishBtn('Обменяю ' + vpFmtK(card.count_ready_to_exchange), 2)}<a href="${escapeHtml(location.origin + '/card/' + card.id)}" target="_blank" rel="noopener" style="${pillCss(false)}text-decoration:none;">Владельцы ${vpFmtK(card.count_owners)}</a>
          </div>
          ${authorPill ? `<div style="margin-top:12px;">${authorPill}</div>` : ''}
          <div class="rh-vp-wish-status" style="margin-top:12px;font-size:13px;min-height:18px;"></div>
          ${card.title?.dir ? `<div style="margin-top:6px;"><a href="${escapeHtml(location.origin + '/manga/' + card.title.dir)}" target="_blank" rel="noopener" style="color:#93c5fd;font-size:14px;text-decoration:none;">Открыть тайтл →</a></div>` : ''}
          <div style="margin-top:14px;font-size:12px;line-height:1.45;color:${modalMuted};">Хочу/Обменяю — в свои желания · Владельцы — страница карты со списком владельцев. Статистика обновляется раз в сутки.</div>
        </div>
        <button class="rh-vp-modal-x" aria-label="Закрыть" style="position:absolute;top:-6px;right:-6px;width:34px;height:34px;border-radius:50%;border:none;background:#2b2c31;color:#fff;font-size:18px;line-height:1;cursor:pointer;z-index:3;box-shadow:0 2px 8px rgba(0,0,0,.5);">×</button>
      </div>`;
    const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
    overlay.querySelector('.rh-vp-modal-x').addEventListener('click', close);
    document.addEventListener('keydown', esc);
    // Хочу/Обменяю → добавить карту в свои желания (wish_type 1/2).
    overlay.querySelectorAll('.rh-vp-wish').forEach(btn => {
      btn.addEventListener('mouseenter', () => { btn.style.background = lightModal ? '#dbeafe' : '#39415d'; });
      btn.addEventListener('mouseleave', () => { btn.style.background = modalPill; });
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        const wt = Number(btn.getAttribute('data-wt'));
        const status = overlay.querySelector('.rh-vp-wish-status');
        btn.disabled = true; btn.style.opacity = '.6';
        const r = await rhApi('/api/v2/inventory/wishes/', { method: 'POST', body: { card: card.id, wish_type: wt } }).catch(() => null);
        btn.disabled = false; btn.style.opacity = '';
        if (r && (r.ok || r.status === 200 || r.status === 201)) {
          status.style.color = '#22c55e';
          status.textContent = wt === 1 ? '✓ Добавлено в «Хочу»' : '✓ Добавлено в «Обменяю»';
        } else {
          status.style.color = '#fca5a5';
          status.textContent = 'Не удалось: ' + (r ? apiErrText(r.data, r.status) : 'сеть недоступна');
        }
      });
    });
    document.body.appendChild(overlay);
  }
  function vpClubsSection(clubs) {
    const items = (clubs || []).slice(0, 12).map(c => `
      <a class="rh-vp-club" href="${escapeHtml(location.origin + '/guild/' + (c.dir || c.id) + '/about')}" target="_blank" rel="noopener">
        <img src="${escapeHtml(vpMedia(c.avatar?.mid || c.avatar?.high))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <b class="text-foreground">${escapeHtml(c.name || '')}</b>
        <span class="text-muted-foreground">${vpNum(c.cur_level)} уровень</span></a>`).join('');
    return vpSection('Гильдии', items ? `<div class="rh-vp-clubs">${items}</div>` : vpEmptySection(clubs), 'rh-vp-social-section');
  }
  // Сетка людей (друзья/подписчики): аватар + ник, ссылка на профиль.
  function vpPeopleGrid(people) {
    const items = people.slice(0, 60).map(f => `
      <a class="rh-vp-person" href="${escapeHtml(location.origin + '/user/' + f.id)}" target="_blank" rel="noopener">
        <span class="rh-vp-person-avatar">${vpAvatar(f.avatar, 80, true)}${vpAvatarFrame(f.frame)}</span>
        <span class="text-foreground" title="${escapeHtml(f.username || '')}">${escapeHtml(f.username || '')}</span>
        ${f.tagline ? `<small class="text-muted-foreground">${escapeHtml(f.tagline)}</small>` : ''}</a>`).join('');
    return `<div class="rh-vp-people">${items}</div>`;
  }
  function vpFriendsSection(friends) {
    return vpSection('Друзья', friends?.length ? vpPeopleGrid(friends) : vpEmptySection(friends), 'rh-vp-social-section',
      friends?.length ? '<button type="button" class="rh-vp-section-action" data-vp-tab="social">Показать все</button>' : '');
  }
  function vpEmptySection(items) {
    if (items === 'loading') return '<div class="rh-vp-empty text-muted-foreground">Загружаю…</div>';
    return items == null
      ? '<div class="rh-vp-empty text-muted-foreground"><span>Недоступно</span><span class="rh-vp-info" tabindex="0" title="Сайт не предоставил данные этого раздела для текущего профиля." aria-label="Сайт не предоставил данные этого раздела">?</span></div>'
      : '<div class="rh-vp-empty text-muted-foreground">Пусто</div>';
  }
  function vpAwardsSection(label, items, kind, expanded = false) {
    const rows = (Array.isArray(items) ? items : []).slice(0, expanded ? 120 : 7).map(item => {
      const award = item.badge || item.achievement || item;
      const title = award.name || award.title || '';
      const cover = award.cover || award.image || award.icon;
      return `<div class="rh-vp-award"><div class="rh-vp-award-image">${vpAvatar(typeof cover === 'string' ? { high: cover } : cover, 80, true)}</div><span title="${escapeHtml(title)}">${escapeHtml(title)}</span></div>`;
    }).join('');
    return vpSection(label, rows ? `<div class="rh-vp-awards ${expanded ? 'is-expanded' : ''}">${rows}</div>` : vpEmptySection(items), 'rh-vp-feature-section',
      items?.length > 7 ? `<button type="button" class="rh-vp-section-action" data-vp-expand-awards="${kind}">${expanded ? 'Свернуть' : 'Показать все'}</button>` : '');
  }
  // Текст коммента приходит как дважды-экранированный HTML — разэкранируем и вырезаем теги.
  function vpCommentText(html) {
    const un = String(html || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    return un.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function vpCommentsSection(comments) {
    if (comments === 'loading') return vpSection('Комментарии', '<div style="color:#9ca3af;text-align:center;padding:16px;">Загружаю…</div>');
    if (!comments || !comments.length) return vpSection('Комментарии', vpEmptySection(comments));
    const rows = comments.slice(0, 60).map(c => {
      const u = c.user || {};
      const text = escapeHtml(vpCommentText(c.text));
      return `<div style="display:flex;gap:10px;padding:11px 0;border-top:1px solid #27272a;">
          <a href="${escapeHtml(location.origin + '/user/' + u.id)}" target="_blank" rel="noopener" style="flex:none;">${vpAvatar(u.avatar, 38)}</a>
          <div style="min-width:0;">
            <div style="color:#e5e7eb;font-size:13px;font-weight:600;">${escapeHtml(u.username || '')}</div>
            <div style="color:#cbd5e1;font-size:13px;line-height:1.4;margin-top:2px;word-break:break-word;">${text}</div>
          </div></div>`;
    }).join('');
    return vpSection(`Комментарии <span class="rh-vp-count">${comments.length}</span>`, `<div style="margin-top:-11px;">${rows}</div>`);
  }
  // Вкладка «Закладки»: сетка обложек тайтлов из /api/v2/users/{id}/bookmarks/.
  function vpBookmarksContent(bms) {
    if (bms === 'loading') return '<div style="text-align:center;color:#9ca3af;padding:34px;">Загружаю закладки…</div>';
    if (!bms || !bms.length) return vpSection('Закладки', vpEmptySection(bms));
    const items = bms.slice(0, 200).map(b => {
      const t = b.title || {};
      const cover = vpMedia(t.cover?.mid || t.cover?.high);
      const rating = t.avg_rating ? `<span style="position:absolute;top:4px;left:4px;background:rgba(0,0,0,.72);color:#ffd166;font-size:10px;font-weight:700;border-radius:6px;padding:1px 5px;">★ ${escapeHtml(String(t.avg_rating))}</span>` : '';
      const prog = (b.read_progress != null && b.read_progress_total)
        ? `<span style="position:absolute;bottom:0;left:0;right:0;background:rgba(0,0,0,.72);color:#e5e7eb;font-size:10px;text-align:center;padding:2px 0;">${vpNum(b.read_progress)} / ${vpNum(b.read_progress_total)}</span>` : '';
      return `<a href="${escapeHtml(location.origin + '/manga/' + (t.dir || ''))}" target="_blank" rel="noopener" style="text-decoration:none;display:flex;flex-direction:column;gap:6px;">
          <div style="position:relative;aspect-ratio:2/3;border-radius:10px;overflow:hidden;background:#0f1013;border:1px solid #27272a;">
            <img src="${escapeHtml(cover)}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.style.visibility='hidden'">${rating}${prog}</div>
          <span style="color:#e5e7eb;font-size:12px;line-height:1.25;max-height:30px;overflow:hidden;">${escapeHtml(t.main_name || '')}</span></a>`;
    }).join('');
    return vpSection(`Закладки <span style="color:#6b7280;font-weight:600;">${bms.length}</span>`,
      `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:12px;">${items}</div>`);
  }
  // Полная раскладка в стиле сайта: вкладки (кликабельные) + контент активной вкладки.
  function vpNativeHtml(u, st) {
    st = st || {};
    const tab = st.tab || 'profile';
    const tabs = [['profile', 'Профиль'], ['bookmarks', 'Закладки'], ['inventory', 'Инвентарь'], ['social', 'Социальное']]
      .map(([id, label]) => `<button type="button" data-vp-tab="${id}" data-state="${tab === id ? 'active' : 'inactive'}" class="rh-vp-tab inline-flex relative text-sm items-center h-full justify-center whitespace-nowrap ring-offset-background transition-all focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cs-tabs-item font-medium rounded-md hover:bg-accent data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow data-[state=active]:hover:opacity-85 px-4 py-1 group">${label}</button>`).join('');
    let content;
    if (tab === 'bookmarks') {
      content = vpBookmarksContent(st.bookmarks);
    } else if (tab === 'inventory') {
      content = vpCardsSection(st.cards) || vpSection('Карты', vpEmptySection(st.cards));
    } else if (tab === 'social') {
      const load = '<div class="rh-vp-empty text-muted-foreground">Загружаю…</div>';
      const empt = '<div class="rh-vp-empty text-muted-foreground">Пусто</div>';
      const peopleSec = (title, list) => list === 'loading'
        ? vpSection(title, load)
        : vpSection(`${title}${Array.isArray(list) ? ` <span class="rh-vp-count">${list.length}</span>` : ''}`, Array.isArray(list) && list.length ? vpPeopleGrid(list) : vpEmptySection(list));
      content = `<div class="rh-vp-stack">
          ${peopleSec('Друзья', st.friends)}
          ${peopleSec('Подписчики', st.followers)}
        </div>`;
    } else {
      const allStats = [
        ['views', 'Прочитано', vpNum(u.chapters_read ?? u.count_views)],
        ['likes', 'Лайки', vpNum(u.count_votes)],
        ['friends', 'Друзья', vpNum(u.count_friends)],
        ['posts', 'Посты', vpNum(u.count_posts)],
        ['comments', 'Комменты', vpNum(u.count_comments)],
        ['chapters', 'Глав', vpNum(u.chapters_read)],
        ['cards', 'Карт', vpNum(u.count_cards)],
        ['subs', 'Подписчики', vpNum(u.count_subscribers)]
      ];
      const statCell = ([ic, l, v]) => `<li class="rh-vp-stat cs-layout-stats-item border-border bg-card flex flex-col rounded-md border p-4">
          <span class="rh-vp-stat-icon text-foreground">${vpIcon(ic, 32)}</span>
          <h4 class="rh-vp-stat-label cs-text text-sm leading-sm font-medium text-muted-foreground">${l}</h4>
          <p class="rh-vp-stat-value cs-text text-xl leading-xl font-semibold text-current">${v}</p></li>`;
      // Как на обычном профиле: 5 окошек + «Больше ↗»; клик открывает модалку «Дополнительная статистика».
      const statCells = allStats.slice(0, 5).map(statCell).join('')
        + `<li data-vp-stats-more class="rh-vp-more cs-button z-0 cursor-pointer group box-border appearance-none select-none whitespace-nowrap font-medium subpixel-antialiased transition-all tap-highlight-transparent transform-gpu data-[pressed=true]:scale-[0.97] opacity-100 outline-none focus-visible:outline-hidden ring-0 px-4 min-w-9 text-sm hover:bg-primary/20 hover:text-primary cs-layout-stats-item border-border bg-card relative flex h-full items-center justify-center overflow-hidden rounded-md border before:hidden">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 196 111" fill="currentColor" stroke="none" class="fill-skeleton group-hover:fill-primary absolute inset-0 z-[-1] h-full w-full scale-[1.5] rounded-md transition-all group-hover:scale-[2]" aria-hidden="true"><path d="M70 46.5 29-19l62 61L77.5-8 127-5l-21.5 49.5 86-69.5 37 46.5L115 58l104.5 23.5-28 33L86 56l37.5 27.5-18 23L73 122V95l29.5-11.5-25-21.5-57 60-23-24L70 56l-82.5 20V25.5l82.5 21Z"></path></svg>
            <span class="rh-vp-more-button cs-button z-0 cursor-pointer group relative inline-flex items-center justify-center box-border appearance-none outline-none select-none whitespace-nowrap min-w-max font-medium subpixel-antialiased transition-all tap-highlight-transparent transform-gpu data-[pressed=true]:scale-[0.97] opacity-100 focus-visible:outline-hidden ring-0 bg-secondary text-secondary-foreground hover:bg-secondary/80 rounded-full px-4 h-9 min-w-9 text-sm gap-2">Больше
              <svg class="rh-vp-more-icon" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 18 18" stroke-width="1.5" stroke="currentColor" fill="none" aria-hidden="true"><path d="M7 4.1333h7.1536v7.1536M4.1367 14.1504l9.9172-9.9172" stroke-linecap="round" stroke-linejoin="round"></path></svg>
            </span>
          </li>`;
      const friendsSec = vpFriendsSection(st.friends) || '';
      const clubsSec = vpClubsSection(st.clubs) || '';
      // На обычной странице профиля отображается только витрина избранных карточек.
      // Полная коллекция остаётся исключительно во вкладке «Инвентарь».
      const favoriteCardsSec = vpCardsSection(st.favoriteCards, 'Избранные карточки', 'favorites')
        || vpSection('Избранные карточки', vpEmptySection(st.favoriteCards), 'rh-vp-showcase');
      const commentsSec = vpCommentsSection(st.comments);
      const topRight = vpAwardsSection('Бейджи', st.badges, 'badges', st.expandedAwards?.badges)
        + vpAwardsSection('Ачивки', st.achievements, 'achievements', st.expandedAwards?.achievements);
      const followers = st.followers;
      const followersSec = vpSection('Подписчики', Array.isArray(followers) && followers.length ? vpPeopleGrid(followers) : vpEmptySection(followers), 'rh-vp-social-section');
      const publishersSec = vpSection('Паблишеры', vpEmptySection(st.publishers), 'rh-vp-social-section');
      const below = `${favoriteCardsSec}<div class="rh-vp-social-grid">${publishersSec}${clubsSec}${friendsSec}${followersSec}</div>${commentsSec}`;
      content = `<div class="rh-vp-stack">
          <div class="rh-vp-layout">
            <ul class="rh-vp-stats cs-layout-stats-root cs-section grid w-full gap-2 grid-cols-2">${statCells}</ul>
            <div class="rh-vp-main-column">${topRight}</div>
          </div>
          ${below}
        </div>`;
    }
    return `
      <style>
        .rh-vp-shell,.rh-vp-shell *{box-sizing:border-box}
        .rh-vp-shell{width:100%;max-width:1280px;margin:0 auto 48px;padding:0}
        .rh-vp-tabs-viewport{position:relative;overflow-x:auto;overflow-y:hidden;width:100%;margin-bottom:8px;scrollbar-width:none}
        .rh-vp-tabs-viewport::-webkit-scrollbar{display:none}
        .rh-vp-tabs-list{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:5px;border-radius:22px;white-space:nowrap}
        .rh-vp-tab{height:28px;min-width:0;border:0;cursor:pointer;font:inherit;font-size:14px;font-weight:500;line-height:20px}
        .rh-vp-stack{display:flex;flex-direction:column;gap:8px}
        .rh-vp-layout{display:grid;grid-template-columns:400px minmax(0,1fr);gap:8px;align-items:start}
        .rh-vp-main-column{min-width:0;align-self:stretch;display:grid;grid-template-rows:repeat(2,minmax(0,1fr));gap:8px}
        .rh-vp-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0;padding:0;list-style:none;align-content:start}
        .rh-vp-stats>li{min-width:0;height:147px;list-style:none}
        .rh-vp-stat{width:100%;height:147px;padding:16px;border-radius:var(--theme-radius,22px)}
        .rh-vp-stat-icon{display:flex;width:32px;height:32px}
        .rh-vp-stat-label{margin:auto 0 0;font-size:14px;font-weight:500;line-height:20px}
        .rh-vp-stat-value{margin:0;font-size:24px;font-weight:600;line-height:33.6px}
        .rh-vp-more{height:147px;padding:0 16px;border-radius:22px;cursor:pointer;font-size:14px;font-weight:500;line-height:20px}
        .rh-vp-more-button{gap:8px;font-size:14px;line-height:20px}
        .rh-vp-more-icon{width:20px;height:20px;flex:none}
        .rh-vp-section{min-width:0;padding:16px;border-radius:var(--theme-radius,22px);gap:12px}
        .rh-vp-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:36px}
        .rh-vp-section-title{margin:0;font-size:18px;font-weight:600;line-height:22.5px}
        .rh-vp-count{opacity:.55;font-size:.82em;font-weight:600}
        .rh-vp-section-body{min-width:0}
        .rh-vp-feature-section{min-height:224px}
        .rh-vp-feature-section .rh-vp-section-body,.rh-vp-showcase .rh-vp-section-body{display:flex;align-items:center;flex:1;min-width:0}
        .rh-vp-social-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
        .rh-vp-social-section{min-height:224px}
        .rh-vp-showcase{min-height:320px}
        .rh-vp-section-action{flex:none;border:0;border-radius:999px;padding:7px 12px;min-height:30px;background:hsl(var(--r-background,225 8% 8%));color:inherit;font-family:inherit;font-size:12px;font-weight:500;line-height:16px;cursor:pointer}
        .rh-vp-section-action:hover{opacity:.8}
        .rh-vp-section-action:focus-visible,.rh-vp-info:focus-visible{outline:2px solid currentColor;outline-offset:3px}
        .rh-vp-awards{display:flex;gap:16px;width:100%;overflow:auto;scrollbar-width:thin;padding:4px 2px 12px}
        .rh-vp-awards.is-expanded{flex-wrap:wrap}
        .rh-vp-award{display:flex;flex:0 0 calc((100% - 96px)/7);min-width:80px;flex-direction:column;align-items:center;gap:12px}
        .rh-vp-award-image{width:80px;height:80px}
        .rh-vp-award>span{font-size:14px;line-height:20px;text-align:center;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
        .rh-vp-people{display:flex;align-items:flex-start;gap:18px;min-width:0;overflow-x:auto;overflow-y:hidden;padding:2px 1px 7px;scrollbar-width:thin}
        .rh-vp-person{display:flex;flex:0 0 calc((100% - 80px)/6);min-width:84px;flex-direction:column;align-items:center;gap:8px;color:inherit;text-decoration:none}
        .rh-vp-person img,.rh-vp-person video{border:1px solid rgba(127,127,127,.2)}
        .rh-vp-person>span:not(.rh-vp-person-avatar){display:block;width:100%;overflow:hidden;text-align:center;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500;line-height:20px}
        .rh-vp-person small{max-width:100%;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;margin-top:-3px}
        .rh-vp-person-avatar{position:relative;display:block;width:80px;height:80px;flex:none}
        .rh-vp-person-avatar .g-avatar-frame{position:absolute;inset:-6%;width:112%;height:112%;object-fit:contain;pointer-events:none;border:0}
        .rh-vp-clubs{display:flex;flex-wrap:wrap;gap:18px}
        .rh-vp-club{display:flex;width:112px;min-width:0;flex-direction:column;align-items:center;gap:6px;color:inherit;text-decoration:none}
        .rh-vp-club img{width:84px;height:84px;border-radius:18px;object-fit:cover;background:#27272a}
        .rh-vp-club b{display:block;max-width:112px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600}
        .rh-vp-club span{font-size:11px}
        .rh-vp-card-grid{display:grid;width:100%;min-width:0;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:16px}
        .rh-vp-empty{display:flex;gap:8px;align-items:center;justify-content:center;width:100%;min-height:64px;padding:24px;text-align:center;font-size:14px}
        .rh-vp-info{display:inline-grid;place-items:center;border:1px solid currentColor;border-radius:50%;width:15px;height:15px;font-size:10px;opacity:.6;cursor:help;flex:none}
        @media (max-width:1312px){.rh-vp-shell{width:calc(100% - 32px)}}
        @media (max-width:1023px){
          .rh-vp-layout{grid-template-columns:1fr}
          .rh-vp-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
          .rh-vp-main-column{grid-template-rows:auto}
        }
        @media (max-width:640px){
          .rh-vp-shell{width:calc(100% - 16px)}
          .rh-vp-stats{grid-template-columns:repeat(3,minmax(0,1fr))}
          .rh-vp-stats>li,.rh-vp-stat,.rh-vp-more{height:132px}
          .rh-vp-card-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
          .rh-vp-social-grid{grid-template-columns:1fr}
          .rh-vp-person{flex-basis:calc((100% - 32px)/3);min-width:76px}
          .rh-vp-section{padding:14px}
          .rh-vp-stat{padding:12px}
          .rh-vp-stat-label{font-size:12px;line-height:18px}
          .rh-vp-stat-value{font-size:20px}
        }
      </style>
      <div class="rh-vp-shell">
        <div class="rh-vp-tabs-viewport">
          <div class="rh-vp-tabs-list inline-flex items-center justify-center gap-2 text-foreground h-10 p-1 cs-tabs-list bg-white dark:bg-secondary rounded-full">${tabs}</div>
        </div>
        ${content}
      </div>`;
  }
  function vpFindWall() {
    return rhDeepestContaining(['закрытый аккаунт', 'Вернуться назад'])
      || rhDeepestContaining(['закрытый аккаунт', 'Только владелец'])
      || rhDeepestContaining(['закрытый аккаунт']);
  }
  function vpCleanup() {
    document.querySelectorAll('[data-rh-vp-hidden]').forEach(e => { e.style.display = ''; e.removeAttribute('data-rh-vp-hidden'); });
    document.querySelectorAll('.rh-vp-card, .rh-vp-reveal-btn, .rh-vp-modal').forEach(n => n.remove());
    viewPrivateRevealedId = '';
    viewPrivateArmUid = '';
    vpState = null;
  }
  function vpRenderPanel() {
    if (vpState && vpState.container && vpState.container.isConnected) {
      vpState.container.innerHTML = vpNativeHtml(vpState.u, vpState);
    }
  }
  async function vpOnTabClick(e) {
    if (!vpState) return;
    const awards = e.target?.closest?.('[data-vp-expand-awards]');
    if (awards) {
      const kind = awards.dataset.vpExpandAwards;
      if (!['badges', 'achievements'].includes(kind)) return;
      vpState.expandedAwards = { ...vpState.expandedAwards, [kind]: !vpState.expandedAwards?.[kind] };
      vpRenderPanel(); return;
    }
    // «Больше ↗» в статах — открываем модалку «Дополнительная статистика» (как на обычном профиле).
    const moreEl = e.target && e.target.closest ? e.target.closest('[data-vp-stats-more]') : null;
    if (moreEl) { vpShowStatsModal(vpState.u); return; }
    // Клик по карте — открыть модалку с деталями (данные уже в vpState.cards).
    const cardEl = e.target && e.target.closest ? e.target.closest('[data-vp-card]') : null;
    if (cardEl) {
      const source = cardEl.getAttribute('data-vp-card-source') === 'favorites' ? vpState.favoriteCards : vpState.cards;
      const it = (source || [])[Number(cardEl.getAttribute('data-vp-card'))];
      if (it) vpShowCardModal(it.card || it);
      return;
    }
    const el = e.target && e.target.closest ? e.target.closest('[data-vp-tab]') : null;
    if (!el) return;
    const tab = el.getAttribute('data-vp-tab');
    if (tab === vpState.tab) return;
    vpState.tab = tab;
    // Закладки тянем лениво при первом открытии вкладки.
    if (tab === 'bookmarks' && vpState.bookmarks == null) {
      vpState.bookmarks = 'loading';
      vpRenderPanel();
      const uid = vpState.uid;
      const r = await rhApi(`/api/v2/users/${uid}/bookmarks/?page=1`).catch(() => null);
      if (vpState?.uid === uid) vpState.bookmarks = r?.ok ? r.data?.results || r.data?.content || [] : null;
    }
    // Во вкладке «Социальное» лениво загружаются только подписчики.
    // Комментарии принадлежат основной странице профиля и загружаются при раскрытии.
    if (tab === 'social' && vpState.followers == null) {
      vpState.followers = 'loading';
      vpRenderPanel();
      const uid = vpState.uid;
      const fr = await rhApi(`/api/v2/users/followers/?count=20&id=${uid}&page=1&sub_type=author_users`).catch(() => null);
      if (vpState?.uid === uid) {
        vpState.followers = fr?.ok ? fr.data?.results || fr.data?.content || [] : null;
      }
    }
    vpRenderPanel();
  }
  async function vpReveal(uid, wall) {
    if (viewPrivateBusy) return;
    viewPrivateBusy = true;
    try {
      const [ur, cr, fr, cl, fav, cm] = await Promise.all([
        rhApi(`/api/v2/users/${uid}/`),
        rhApi(`/api/v3/inventory/items/cards/${uid}/?group_by=card_id&page=1`).catch(() => null),
        rhApi(`/api/v2/users/${uid}/friends/?page=1`).catch(() => null),
        rhApi(`/api/v2/users/${uid}/clubs/`).catch(() => null),
        rhApi(`/api/v3/inventory/items/cards/${uid}/?is_favorite=true&group_by=card_id&page=1`).catch(() => null),
        rhApi(`/api/v2/activity/comments/?page=1&profile_id=${uid}`).catch(() => null)
      ]);
      const u = ur?.data?.content || ur?.data;
      if (!ur?.ok || String(u?.id) !== uid || profileUidFromPath() !== uid) { viewPrivateRevealedId = ''; return; }
      if (!wall?.isConnected) wall = vpFindWall();
      if (!wall?.parentElement) return;
      const pick = x => x?.ok ? Array.isArray(x.data) ? x.data : (x.data?.results || x.data?.content || []) : null;
      // Сохраняем вкладку и уже загруженные ленивые данные, если раскрываем тот же профиль (React мог убрать карточку).
      const same = vpState && vpState.uid === uid;
      const keepTab = same ? vpState.tab : 'profile';
      const keepBm = same ? vpState.bookmarks : null;
      const keepFollowers = same ? vpState.followers : null;
      if (wall) { wall.style.display = 'none'; wall.dataset.rhVpHidden = '1'; }
      document.querySelectorAll('.rh-vp-card').forEach(n => n.remove());
      const card = document.createElement('div');
      card.className = 'rh-vp-card';
      card.dataset.uid = uid;
      // Растягиваем на всю ширину родителя (align-self:stretch перебивает align-items:center flex-контейнера
      // страницы) — иначе карточка сжимается по ширине контента и «плавает» при смене вкладок. Центрируем
      // контент внутренней обёрткой в vpNativeHtml.
      card.style.cssText = 'align-self:stretch;width:100%;margin:0;padding:0;box-sizing:border-box;';
      const anchor = (wall && wall.parentElement) ? wall.parentElement : document.body;
      anchor.insertBefore(card, wall ? wall.nextSibling : null);
      card.addEventListener('click', vpOnTabClick); // делегированный клик по вкладкам (переживает re-render innerHTML)
      vpState = {
        uid,
        u,
        cards: pick(cr),
        favoriteCards: pick(fav),
        friends: pick(fr),
        clubs: pick(cl),
        bookmarks: keepBm,
        followers: keepFollowers ?? (Number(u.count_subscribers) === 0 ? [] : null),
        badges: Array.isArray(u.badges) ? u.badges : null,
        achievements: Array.isArray(u.achievements) ? u.achievements : null,
        comments: pick(cm),
        tab: keepTab,
        container: card
      };
      vpRenderPanel();
      viewPrivateRevealedId = uid;
    } finally {
      viewPrivateBusy = false;
    }
  }
  function vpEnsureButton(uid, wall) {
    if (document.querySelector('.rh-vp-reveal-btn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rh-vp-reveal-btn cs-button';
    btn.textContent = 'Показать профиль';
    btn.style.cssText = 'display:block;width:fit-content;min-width:180px;margin:12px auto 0;padding:10px 20px;border-radius:999px;border:1px solid var(--theme-border-color,hsl(var(--r-border,240 4% 20%)));background:hsl(var(--r-secondary,240 4% 16%));color:hsl(var(--r-foreground,0 0% 98%));font:inherit;font-weight:600;cursor:pointer;';
    btn.addEventListener('mouseenter', () => { btn.style.opacity = '.85'; });
    btn.addEventListener('mouseleave', () => { btn.style.opacity = '1'; });
    btn.addEventListener('click', async () => {
      if (viewPrivateBusy || btn.disabled) return;
      btn.disabled = true; btn.textContent = 'Загружаю…';
      try {
        await vpReveal(uid, wall);
        if (!document.querySelector(`.rh-vp-card[data-uid="${uid}"]`)) throw new Error('Сайт пока не предоставил данные профиля. Попробуй ещё раз.');
      } catch (error) {
        btn.textContent = 'Повторить загрузку'; btn.title = String(error?.message || error);
      } finally {
        btn.disabled = false;
      }
    });
    // Под всем содержимым стены (последним элементом) — гарантированно ниже «Вернуться назад».
    wall.appendChild(btn);
  }
  async function applyViewPrivate() {
    const m = location.pathname.match(/^\/user\/(\d+)/);
    if (!m) { if (viewPrivateRevealedId || document.querySelector('.rh-vp-card, .rh-vp-reveal-btn')) vpCleanup(); return; }
    const uid = m[1];
    // Сменили профиль — сброс.
    if (viewPrivateRevealedId && viewPrivateRevealedId !== uid) vpCleanup();
    const wall = vpFindWall();
    // Уже раскрыт этот профиль — держим стену скрытой, панель на месте.
    if (viewPrivateRevealedId === uid) {
      if (wall && wall.style.display !== 'none') { wall.style.display = 'none'; wall.dataset.rhVpHidden = '1'; }
      if (!document.querySelector(`.rh-vp-card[data-uid="${uid}"]`)) vpReveal(uid, wall);
      return;
    }
    if (!wall) { document.querySelectorAll('.rh-vp-reveal-btn').forEach(n => n.remove()); return; } // открытый профиль
    // Не вставляем узлы во время гидратации React (иначе hydration mismatch #418) — ждём ~1.2с
    // после первого обнаружения стены. setTimeout гарантирует повторную проверку даже без мутаций.
    if (viewPrivateArmUid !== uid) { viewPrivateArmUid = uid; viewPrivateArmAt = Date.now(); setTimeout(() => applyViewPrivate(), 1300); return; }
    if (Date.now() - viewPrivateArmAt < 1200) return;
    vpEnsureButton(uid, wall);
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
        const res = await apiFetch(location.origin + '/api/v2/users/current/', { credentials: 'include' });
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

  // ===== Профиль: публичная сводка под полосой уровня =====
  // Показываем только данные, которые публичный API уже отдаёт для открытого профиля.
  function profileUidFromPath() {
    const m = location.pathname.match(/^\/user\/(\d+)/);
    return m ? m[1] : '';
  }
  function fmtLastSeenFull(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  // Русское склонение: forms = [1, 2-4, 5+] (напр. ['минуту','минуты','минут']).
  function ruPlural(n, forms) {
    const n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
    return forms[2];
  }
  // Относительное «сколько назад»: минуты → часы → дни → недели → месяцы → годы.
  function relLastSeen(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const sec = Math.max(0, (Date.now() - d.getTime()) / 1000);
    if (sec < 90) return 'только что';
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} ${ruPlural(min, ['минуту', 'минуты', 'минут'])} назад`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} ${ruPlural(hr, ['час', 'часа', 'часов'])} назад`;
    const day = Math.floor(hr / 24);
    if (day < 7) return `${day} ${ruPlural(day, ['день', 'дня', 'дней'])} назад`;
    if (day < 30) { const wk = Math.floor(day / 7); return `${wk} ${ruPlural(wk, ['неделю', 'недели', 'недель'])} назад`; }
    if (day < 365) { const mo = Math.floor(day / 30); return `${mo} ${ruPlural(mo, ['месяц', 'месяца', 'месяцев'])} назад`; }
    const yr = Math.floor(day / 365);
    return `${yr} ${ruPlural(yr, ['год', 'года', 'лет'])} назад`;
  }
  function ensureOnlineStyle() {
    if (document.getElementById('rh-online-style')) return;
    const style = document.createElement('style');
    style.id = 'rh-online-style';
    style.textContent = ReMangaProfilePresence.styles;
    document.head.appendChild(style);
  }
  function removeOnlineFrame() { document.getElementById('rh-online-frame')?.remove(); poUid = ''; }
  function injectOnlineFrame(data) {
    const bar = document.querySelector('.cs-layout-heading-container .cs-user-level') || document.querySelector('.cs-user-level');
    if (!bar?.parentElement) return false;
    ensureOnlineStyle();
    const view = ReMangaProfilePresence.render(data, { includeInsights: state?.settings?.profileInsightsOnPage !== false });
    let frame = document.getElementById('rh-online-frame');
    if (!frame) { frame = document.createElement('div'); frame.id = 'rh-online-frame'; frame.setAttribute('role', 'status'); frame.setAttribute('aria-live', 'polite'); }
    frame.className = `rho-${view.kind}`;
    // Keep the same node: replacing it on each observer callback causes a
    // mutation loop and makes relative times and hover state flicker.
    if (frame.innerHTML !== view.html) frame.innerHTML = view.html;
    if (frame.parentElement !== bar.parentElement || frame.previousElementSibling !== bar) bar.parentElement.insertBefore(frame, bar.nextSibling);
    return true;
  }
  async function applyProfileOnline() {
    const s = state?.settings || {};
    const uid = profileUidFromPath();
    if (s.profileOnlineOnPage === false || !uid) { removeOnlineFrame(); return; }
    const existing = document.getElementById('rh-online-frame');
    if (existing && poUid !== uid) removeOnlineFrame();
    const cached = poCache[uid];
    if (cached) {
      if (injectOnlineFrame(cached)) poUid = uid;
      if (Date.now() - cached.at < 60000) return;
    }
    if (poFetching) return;
    poFetching = true;
    try {
      const r = await apiFetch(location.origin + '/api/v2/users/' + encodeURIComponent(uid) + '/', { credentials: 'include' })
        .then(x => x.ok ? x.json() : null).catch(() => null);
      const u = (r && (r.content || r)) || null;
      if (!u) {
        poCache[uid] = { isOnline: null, lastSeen: '', isPrivate: true, at: Date.now() };
        if (profileUidFromPath() === uid && injectOnlineFrame(poCache[uid])) poUid = uid;
        return;
      }
      const data = {
        isOnline: typeof u.is_online === 'boolean' ? u.is_online : null, lastSeen: u.last_seen_date || '', at: Date.now(),
        isPrivate: !!u.is_private,
        joined: u.date_joined || '', subscribers: u.count_subscribers ?? null
      };
      poCache[uid] = data;
      if (profileUidFromPath() === uid && injectOnlineFrame(data)) poUid = uid;   // всё ещё тот же профиль
    } finally { poFetching = false; }
  }

  function ensurePremiumObserver() {
    const s = state?.settings || {};
    // Наблюдатель нужен и на страницах профиля («Показать закрытый профиль»), и гильдии (карточка гильдии).
    const active = s.premiumPlusEnabled || s.ppHidePromo || s.ppHideRecommend || s.ppHideAvatarPremium || s.ppHideProfilePremium || s.ppPseudoPremium || location.pathname.startsWith('/user/') || (s.guildOnPage !== false && location.pathname.startsWith('/guild/'));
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
        applyViewPrivate();
        applyGuildCard();
        applyProfileOnline();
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
        const res = await apiFetch(location.origin + '/api/v2/users/current/', { credentials: 'include' });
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
    const theme = activeHelperTheme();
    const subs = [['sources', 'Источники'], ['comments', 'Комментарии'], ['battlepass', 'Battlepass'], ['show', 'Показ'], ['theme', 'Тема']];
    return `
      <div class="settings-tabs" role="tablist" aria-label="Настройки Helper">
        ${subs.map(([id, label]) => `<button class="settings-sub ${settingsSubTab === id ? 'active' : ''}" data-settings-sub="${id}">${label}</button>`).join('')}
      </div>
      ${settingsSubTab === 'battlepass' ? '<div data-bp-settings-slot></div>' : settingsSubTab === 'theme' ? helperThemeTab(theme) : settingsSubTab === 'comments' ? commentsSettingsTab() : settingsSubTab === 'show' ? settingsShowTab() : settingsSourcesTab()}
    `;
  }

  // Keep settings separate from the persistent Tasks host, so opening settings
  // never replaces a running Battlepass queue or resets an edited form on refresh.
  function mountBattlepassSettings() {
    const slot = shadow?.querySelector('[data-bp-settings-slot]');
    if (!slot) return;
    const SMBP = window.SMBP;
    try { SMBP?.injectStyles(shadow); SMBP?.injectStyles(); applyBattlepassTheme(); } catch (_error) {}
    if (bpSettingsHostEl) { slot.appendChild(bpSettingsHostEl); return; }
    const host = document.createElement('div');
    host.className = 'bp-host smbp-body';
    host.dataset.page = 'settings';
    bpSettingsHostEl = host;
    slot.appendChild(host);
    if (typeof SMBP?.renderShellSettingsPage !== 'function') {
      host.innerHTML = '<div class="empty">Battlepass-модуль ещё загружается. Открой раздел повторно.</div>';
      return;
    }
    host.innerHTML = '<div class="empty">Проверяю аккаунт и загружаю настройки Battlepass…</div>';
    SMBP.renderShellSettingsPage(host).then(() => {
      if (bpSettingsHostEl === host && host.isConnected) interfaceUI?.enhance();
    }).catch(error => {
      host.innerHTML = `<div class="empty">Не удалось загрузить настройки: ${escapeHtml(error?.message || error)}</div>`;
    });
  }

  // Единая настройка комментариев: норма, батлпасс и остальные фон-задачи берут отсюда.
  function commentsSettingsTab() {
    const settings = state.settings;
    return `
      <section class="panel-card">
        <div class="section-head"><div><h3>Комментарии</h3><p>Одна общая настройка для дневной нормы, батлпасса и остальных задач.</p></div></div>
        <label class="field">
          <span>На какие сообщения отправлять (текст комментария; один на строку — выбирается случайно; мин. 4 символа без пробелов)</span>
          <textarea data-setting="commentText" rows="3" placeholder="норм&#10;неплохо&#10;топчик">${escapeHtml(settings.commentText || '')}</textarea>
        </label>
        <label class="check"><input type="checkbox" data-setting="deleteComments" ${settings.deleteComments !== false ? 'checked' : ''}> Удалять комментарии после отправки</label>
        <p class="muted small">Кулдаун между комментариями фиксированный — 1 минута.</p>
      </section>`;
  }

  // Настройки → «Показ»: у каждой вкладки свой набор скрываемых блоков.
  function settingsShowTab() {
    const settings = state.settings;
    const group = (title, rows) => `
      <section class="panel-card">
        <div class="section-head"><div><h3>${title}</h3></div></div>
        ${rows.map(([key, label]) => `<label class="check"><input type="checkbox" data-setting="${key}" ${settings[key] ? 'checked' : ''}> ${label}</label>`).join('')}
      </section>`;
    return `
      <section class="panel-card">
        <div class="section-head"><div><h3>Показ блоков</h3><p>Отмеченное скрыто из интерфейса. Настройка своя у каждой вкладки.</p></div></div>
      </section>
      ${group('Фарм · Норма', [['hideNormaLog', 'Скрыть лог прихода молний'], ['hideNormaServerCard', 'Скрыть карточку «Ежедневка»'], ['hideNormaMult', 'Скрыть строку баффа гильдии']])}
      ${group('Фарм · Лайки', [['hideLikesHistory', 'Скрыть историю лайков']])}
      ${group('Фарм · Карты', [['hideCardDrops', 'Скрыть дропы карт']])}
      ${group('Активности · Мурим', [['hideMurimLog', 'Скрыть журнал']])}
      ${group('Город карт · Индикатор данных', [['hideCityDataHealth', 'Скрыть индикатор возле версии'], ['cityHealthOnlyInCity', 'Показывать индикатор только в Городе карт']])}
      ${group('Окна сайта', [['hideCityPromoModal', 'Блокировать полноэкранное объявление «Построй свой город»']])}
      <section class="panel-card"><div class="section-head"><div><h3>Проверка данных <button type="button" class="ui-help" aria-label="Пояснение индикатора данных" data-ui-help="Зелёный — свежие данные без ошибок; жёлтый — временный сбой; серый — свежей проверки ещё нет. Ошибки считаются отдельно для каждого раздела. Индикатор использует существующие фоновые запросы и не опрашивает сайт дополнительно.">?</button></h3></div></div><label class="field"><span>Красный индикатор после неудачных проверок подряд</span><select data-setting="cityHealthFailureThreshold">${[3,5,10].map(n=>`<option value="${n}" ${Number(settings.cityHealthFailureThreshold||3)===n?'selected':''}>${n} проверки</option>`).join('')}</select></label></section>
      ${group('Сообщество · Промокоды', [['hidePromoHistory', 'Скрыть историю кодов']])}
    `;
  }

  function helperThemeTab(theme) {
    const themeGroup = helperThemeSubTab || (theme === 'light' || theme === 'black' ? 'basic' : 'mood');
    const themes = themeGroup === 'basic'
      ? [
          ['light', 'Белая', 'Светлая и чистая схема.'],
          ['black', 'Чёрная', 'Максимально спокойный чёрный интерфейс.']
        ]
      : [
          ['aurora', 'Аврора', 'Бирюзово-фиолетовые акценты.'],
          ['midnight', 'Полночь', 'Глубокая тёмно-синяя схема.'],
          ['forest', 'Лес', 'Мягкие зелёные и тёплые песочные акценты.']
        ];
    const themeName = { light: 'Белая', black: 'Чёрная', aurora: 'Аврора', midnight: 'Полночь', forest: 'Лес' }[theme] || 'Полночь';
    const themeDescription = {
      light: 'Светлая и чистая схема.',
      black: 'Максимально спокойный чёрный интерфейс.',
      aurora: 'Бирюзово-фиолетовые акценты.',
      midnight: 'Глубокая тёмно-синяя схема.',
      forest: 'Мягкие зелёные и тёплые песочные акценты.'
    }[theme] || '';
    return `
      <section class="panel-card helper-theme-card">
        <div class="section-head"><div><h3>Тема Helper</h3><p>Выбери базовую или атмосферную палитру. Изменение сразу применяется ко всему окну и встроенным диалогам.</p></div></div>
        <div class="settings-tabs theme-subtabs" role="tablist" aria-label="Группа тем">
          <button class="settings-sub ${themeGroup === 'basic' ? 'active' : ''}" data-theme-group="basic" role="tab" aria-selected="${themeGroup === 'basic'}">Базовые</button>
          <button class="settings-sub ${themeGroup === 'mood' ? 'active' : ''}" data-theme-group="mood" role="tab" aria-selected="${themeGroup === 'mood'}">Атмосферные</button>
        </div>
        <div class="theme-preview ${theme}"><span>☾</span><div><b>${escapeHtml(themeName)}</b><small>${escapeHtml(themeDescription)}</small></div></div>
        <div class="theme-actions" role="radiogroup" aria-label="Цветовая схема">
          ${themes.map(([id, name, description]) => `<button class="theme-choice ${theme === id ? 'active' : ''}" data-setting="helperTheme" data-value="${id}" role="radio" aria-checked="${theme === id}" title="${escapeAttr(description)}"><i class="theme-dot ${id}"></i>${escapeHtml(name)}${theme === id ? ' ✓' : ''}</button>`).join('')}
        </div>
      </section>
      <section class="panel-card theme-note"><b>Что меняется</b><p>Фон окна, карточки, активные вкладки, кнопки и индикаторы. Сайт ReManga и его темы не затрагиваются.</p></section>
    `;
  }

  function settingsSourcesTab() {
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

  function clampLauncherPosition(left, top, width = 58, height = 58) {
    const margin = 10;
    return {
      left: Math.min(Math.max(Number(left) || margin, margin), Math.max(margin, window.innerWidth - width - margin)),
      top: Math.min(Math.max(Number(top) || margin, margin), Math.max(margin, window.innerHeight - height - margin))
    };
  }

  function applyLauncherPosition() {
    const launcher = shadow?.querySelector('.launcher');
    if (!launcher) return;
    const rect = launcher.getBoundingClientRect();
    const initial = launcherPos || { left: window.innerWidth - (rect.width || 58) - 22, top: window.innerHeight - (rect.height || 58) - 22 };
    launcherPos = clampLauncherPosition(initial.left, initial.top, rect.width || 58, rect.height || 58);
    launcher.style.left = `${launcherPos.left}px`;
    launcher.style.top = `${launcherPos.top}px`;
    launcher.style.right = 'auto';
    launcher.style.bottom = 'auto';
  }

  function saveLauncherPosition() {
    try { localStorage.setItem(LAUNCHER_POS_KEY, JSON.stringify(launcherPos)); } catch (_error) {}
  }

  function finishMenuMotion() {
    requestAnimationFrame(() => { if (interfaceRenderPending) render(true, true); });
  }

  function startLauncherDrag(event) {
    ReMangaPanelMotion.start(event, {
      element: event.currentTarget, threshold: 4,
      clamp: (left, top, rect) => clampLauncherPosition(left, top, rect.width, rect.height),
      onFinish: (position, { moved }) => {
        if (moved) {
          launcherPos = position; launcherSuppressClick = true;
          saveLauncherPosition();
          setTimeout(() => { launcherSuppressClick = false; }, 0);
        }
        finishMenuMotion();
      }
    });
  }

  function startPanelDrag(event) {
    if (event.button !== 0) return;
    if (event.target.closest('button, input, textarea, select, a, [data-action], [data-tab], [data-bp-sub], [data-setting], [data-murim-toggle], [data-murim-sub], label')) return;
    const shell = shadow?.querySelector('.shell');
    if (!shell) return;
    event.preventDefault();
    interfaceUI?.closeFloating();
    ReMangaPanelMotion.start(event, {
      element: shell,
      clamp: (left, top, rect, viewport) => ({
        left: Math.min(Math.max(left, 120 - rect.width), viewport.width - 120),
        top: Math.min(Math.max(top, 0), viewport.height - 44)
      }),
      onFinish: (position, { moved }) => {
        if (moved) panelPos = position;
        finishMenuMotion();
      }
    });
  }

  function applySettingChange(name, value) {
    if (name === 'helperTheme') {
      helperThemeOverride = normalizeHelperThemeName(value);
      helperThemeSubTab = value === 'light' || value === 'black' ? 'basic' : 'mood';
      try { localStorage.setItem('sailorm-helper-theme', helperThemeOverride); } catch (_) {}
      render(true);
    } else if (name === 'normaAuto') {
      if (value) startNormaAuto(); else stopNormaAuto();
    } else if (['hideCityDataHealth','cityHealthOnlyInCity','cityHealthFailureThreshold'].includes(name)) {
      cityDataHealth?.paint();
    } else if (name === 'guildOnPage') {
      if (value) gpFailedDir = '';
      ensurePremiumObserver(); applyGuildCard();
      if (localTab === 'visual') render(true);
    } else if (['guildShowDescription', 'guildTop10Only', 'guildBonusesCollapsed', 'guildShowPosts'].includes(name)) {
      if (name === 'guildShowPosts' && !value && gpTab === 'posts') gpTab = 'about';
      gpMembersExpanded = false; gpDir = ''; applyGuildCard();
      if (localTab === 'visual') render(true);
    } else if (name === 'profileOnlineOnPage') {
      if (value) applyProfileOnline(); else removeOnlineFrame();
      if (localTab === 'visual') render(true);
    } else if (name === 'profileInsightsOnPage') {
      removeOnlineFrame(); applyProfileOnline();
      if (localTab === 'visual') render(true);
    } else if (name === 'murimAutoDust' && !value) render(true);
  }

  function navigateToTab(tab) {
    if (!NAV_GROUPS.some(group => group.tabs.some(([id]) => id === tab))) return;
    interfaceUI?.closeFloating();
    captureScroll();
    if (tab === 'settings' && localTab !== tab) bpSettingsHostEl = null;
    localTab = tab;
    if (['inventory', 'packs', 'battlepass'].includes(localTab)) inventoryIdentityPending = true;
    expandedNavGroup = navigationGroup(localTab).id;
    localNavigationStarted = true;
    rememberNavigationTab(localTab);
    render(false);
    const tabToPersist = localTab;
    activeTabPersistChain = activeTabPersistChain.catch(() => {}).then(() => send('rh_set_active_tab', { tab: tabToPersist })).catch(showError);
    if (localTab === 'chapters') refreshLightningStatus();
    if (localTab === 'likes') refreshLikeStatus();
    if (localTab === 'battlepass') enterOwnedView('battlepass').catch(showError);
    if (localTab === 'city') cityPanel?.load(false);
    if (localTab === 'notifications') notificationPanel?.load();
    if (localTab === 'inventory' || localTab === 'packs') enterOwnedView(localTab).catch(showError);
  }

  // Search refreshes results only: input, caret and custom dropdowns stay mounted.
  function refreshInventoryResults() {
    const overview = shadow.querySelector('[data-inv-overview-results]');
    const same = shadow.querySelector('[data-inv-same-results]');
    if (overview) { overview.innerHTML = invOverviewResults(); bindInventoryResults(overview); }
    if (same) { same.innerHTML = invSameResults(); bindInventoryResults(same); }
  }

  function bindInventoryCardModal(scope) {
    for (const el of scope.querySelectorAll('[data-inv-card-close]')) {
      el.addEventListener('click', () => { invSelectedCardId = 0; invResultCard = null; invCardList = null; render(true); });
    }
    const invCardOv = scope.querySelector('[data-inv-card-overlay]');
    if (invCardOv) invCardOv.addEventListener('click', e => { if (e.target === invCardOv) { invSelectedCardId = 0; invResultCard = null; invCardList = null; render(true); } });
    // Клик по «Хочу»/«Откуда выпадает» → под-вид списка; «Назад» → к карте.
    for (const el of scope.querySelectorAll('[data-card-list]')) {
      el.addEventListener('click', () => {
        const card = invResultCard || (invSelectedCardId ? (cardInv?.cards || []).find(x => x.cardId === invSelectedCardId) : null);
        if (card) invOpenCardList(el.dataset.cardList, card.cardId).catch(showError);
      });
    }
    const cardListBack = scope.querySelector('[data-card-list-back]');
    if (cardListBack) cardListBack.addEventListener('click', () => { invCardList = null; render(true); });
  }

  function bindInventoryResults(root) {
    for (const tile of root.querySelectorAll('[data-inv-card]')) {
      if (invResultBindings.has(tile)) continue;
      invResultBindings.add(tile);
      const open = () => { invSelectedCardId = Number(tile.dataset.invCard) || 0; invCardList = null; render(true); };
      tile.addEventListener('click', open);
      tile.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault(); open();
      });
    }
    for (const button of root.querySelectorAll('[data-inv-merge]')) {
      if (invResultBindings.has(button)) continue;
      invResultBindings.add(button);
      button.addEventListener('click', () => {
        const ids = String(button.dataset.invMerge || '').split(',').map(Number).filter(Boolean);
        invUpgrade('regular', button.dataset.invMergeRank, ids, { immediate: true }).catch(showError);
      });
    }
    const more = root.querySelector('[data-inv-more]');
    if (more && !invResultBindings.has(more)) {
      invResultBindings.add(more);
      more.addEventListener('click', () => { invVisibleLimit += 80; refreshInventoryResults(); });
    }
  }

  function bindEvents() {
    packCoverObserver?.disconnect();packCoverObserver=null;
    if(globalThis.IntersectionObserver)packCoverObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){packCoverObserver.unobserve(entry.target);entry.target.__loadPackCover?.();}},{root:shadow.querySelector('.main-scroll'),rootMargin:'220px'});
    cityPanel?.bind(shadow);
    notificationPanel?.bind(shadow);
    const launcher = shadow.querySelector('.launcher');
    launcher?.addEventListener('pointerdown', startLauncherDrag);
    shadow.querySelector('[data-action="toggle"]')?.addEventListener('click', event => {
      if (launcherSuppressClick) { event.preventDefault(); return; }
      panelOpen = !panelOpen;
      if (panelOpen && localTab === 'settings') bpSettingsHostEl = null;
      render(true);
      if (panelOpen && localTab === 'notifications') notificationPanel?.load();
    });
    shadow.querySelector('[data-action="collapse-sidebar"]')?.addEventListener('click', event => {
      event.preventDefault();
      sidebarCollapsed = !sidebarCollapsed;
      try { localStorage.setItem('sailorm-sidebar-collapsed', sidebarCollapsed ? '1' : '0'); } catch (_e) {}
      if (!sidebarCollapsed) expandedNavGroup = expandedNavGroup || navigationGroup(localTab).id;
      if (interfaceUI) interfaceUI.setCollapsed(sidebarCollapsed); else render(true);
    });
    shadow.querySelector('[data-ui-edit-nav]')?.addEventListener('click', () => interfaceUI?.toggleEditing());
    shadow.querySelector('[data-ui-reset-nav]')?.addEventListener('click', () => interfaceUI?.resetOrder());
    shadow.querySelector('[data-ui-open-themes]')?.addEventListener('click', () => { settingsSubTab = 'theme'; navigateToTab('settings'); });
    shadow.querySelector('[data-ui-close]')?.addEventListener('click', () => { panelOpen = false; render(false); });

    for (const handle of [shadow.querySelector('.workspace-head'), shadow.querySelector('.brand')]) {
      if (handle) handle.addEventListener('pointerdown', startPanelDrag);
    }

    for (const button of shadow.querySelectorAll('[data-tab]')) {
      button.addEventListener('click', () => navigateToTab(button.dataset.tab));
    }

    for (const button of shadow.querySelectorAll('[data-nav-group]')) {
      button.addEventListener('click', () => {
        const group = NAV_GROUPS.find(item => item.id === button.dataset.navGroup);
        if (!group || group.tabs.length < 2) return;
        if (sidebarCollapsed && navigationGroup(localTab).id !== group.id) { navigateToTab(navigationTarget(group)); return; }
        // Expanding a group is navigation too. Polling must not reset this choice
        // while City Cards keeps its existing DOM instead of rendering the shell.
        localNavigationStarted = true;
        captureScroll();
        expandedNavGroup = expandedNavGroup === group.id ? '' : group.id;
        render(false);
      });
    }

    for (const button of shadow.querySelectorAll('[data-visual-sub]')) {
      button.addEventListener('click', () => {
        captureScroll();
        visualSubTab = button.dataset.visualSub;
        render(false);
      });
    }

    for (const button of shadow.querySelectorAll('[data-settings-sub]')) {
      button.addEventListener('click', () => {
        captureScroll();
        const allowedSubs = ['sources', 'comments', 'battlepass', 'show', 'theme'];
        if (button.dataset.settingsSub === 'battlepass' && settingsSubTab !== 'battlepass') bpSettingsHostEl = null;
        settingsSubTab = allowedSubs.includes(button.dataset.settingsSub) ? button.dataset.settingsSub : 'sources';
        render(false);
      });
    }

    for (const button of shadow.querySelectorAll('[data-theme-group]')) {
      button.addEventListener('click', () => {
        captureScroll();
        helperThemeSubTab = button.dataset.themeGroup === 'mood' ? 'mood' : 'basic';
        render(false);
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

    // ===== Вкладка «Инвентарь» =====
    for (const button of shadow.querySelectorAll('[data-inv-sub]')) {
      button.addEventListener('click', () => {
        captureScroll();
        invSubTab = button.dataset.invSub;
        render(false);
        if (invSubTab === 'cards' && !cardInv && !cardInvLoading) scanInventoryCards(true).catch(showError);
        if (invSubTab === 'custom' && !customInv[customCat] && !customLoading) loadCustomInv(customCat,true).catch(showError);
      });
    }
    for (const button of shadow.querySelectorAll('[data-inv-cards-tab]')) {
      button.addEventListener('click', () => {
        captureScroll();
        invCardsTab = button.dataset.invCardsTab;
        // В способах прокачки ранги A/S/RE/EV недоступны — сбрасываем на «Все».
        if (invRank !== 'all' && !INV_UP_RANKS.includes(invRank)) invRank = 'all';
        render(false);
      });
    }
    for (const button of shadow.querySelectorAll('[data-inv-rank]')) {
      button.addEventListener('click', () => { captureScroll(); invRank = button.dataset.invRank; render(false); });
    }
    const invSearch = shadow.querySelector('[data-inv-search]');
    invSearch?.addEventListener('input', () => { invQuery = invSearch.value; invVisibleLimit = 80; refreshInventoryResults(); });
    const invSameSearch = shadow.querySelector('[data-inv-same-search]');
    invSameSearch?.addEventListener('input', () => { invSameQuery = invSameSearch.value; refreshInventoryResults(); });
    for (const [selector, change] of [
      ['[data-inv-sort]', value => { invSort = value; }],
      ['[data-inv-title]', value => { invTitle = value; }],
      ['[data-inv-rank-select]', value => { invBrowseRank = value; }],
      ['[data-inv-same-title]', value => { invSameTitle = value; }]
    ]) {
      const select = shadow.querySelector(selector);
      select?.addEventListener('change', () => { change(select.value); invVisibleLimit = 80; refreshInventoryResults(); });
    }
    const invHideAwk = shadow.querySelector('[data-inv-hide-awk]');
    if (invHideAwk) invHideAwk.addEventListener('change', () => { invHideAwakened = invHideAwk.checked; invVisibleLimit = 80; refreshInventoryResults(); });
    const invHideEv = shadow.querySelector('[data-inv-hide-ev]');
    if (invHideEv) invHideEv.addEventListener('change', () => { invHideEV = invHideEv.checked; invVisibleLimit = 80; refreshInventoryResults(); });
    const invHideRel = shadow.querySelector('[data-inv-hide-re]');
    if (invHideRel) invHideRel.addEventListener('change', () => { invHideRE = invHideRel.checked; invVisibleLimit = 80; refreshInventoryResults(); });
    shadow.querySelector('[data-inv-reset]')?.addEventListener('click', () => {
      invQuery = ''; invTitle = 'all'; invBrowseRank = 'all'; invSort = 'rank';
      invHideAwakened = invHideEV = invHideRE = false; invVisibleLimit = 80; render(true);
    });
    for (const button of shadow.querySelectorAll('[data-inv-craft]')) {
      button.addEventListener('click', () => invCraftStart(button.dataset.invCraft).catch(showError));
    }
    bindInventoryResults(shadow);
    bindInventoryCardModal(shadow);
    // Модалка подтверждения прокачки (в расширении)
    for (const el of shadow.querySelectorAll('[data-inv-confirm-cancel]')) {
      el.addEventListener('click', () => { invConfirm = null; render(true); });
    }
    const invConfirmOk = shadow.querySelector('[data-inv-confirm-ok]');
    if (invConfirmOk) invConfirmOk.addEventListener('click', () => (invConfirm?.craft ? invCraftRunQueue() : invRunUpgrade()).catch(showError));
    const invConfirmOv = shadow.querySelector('[data-inv-confirm-overlay]');
    if (invConfirmOv) invConfirmOv.addEventListener('click', e => { if (e.target === invConfirmOv) { invConfirm = null; render(true); } });
    for (const button of shadow.querySelectorAll('[data-inv-up]')) {
      button.addEventListener('click', () => invUpgrade(button.dataset.invUp, button.dataset.invUpRank).catch(showError));
    }
    bindAction('inv-scan', () => scanInventoryCards());
    bindAction('bp-retry-identity', () => enterOwnedView('battlepass'));
    // ===== Кастомизация =====
    for (const button of shadow.querySelectorAll('[data-custom-cat]')) {
      button.addEventListener('click', () => {
        captureScroll();
        customCat = button.dataset.customCat;
        render(false);
        if (!customInv[customCat] && !customLoading) loadCustomInv(customCat,true).catch(showError);
      });
    }
    for (const button of shadow.querySelectorAll('[data-custom-equip]')) {
      button.addEventListener('click', () => customEquip(Number(button.dataset.customEquip), button.dataset.customUsing === '1').catch(showError));
    }
    bindAction('custom-load', () => loadCustomInv(customCat));

    settingsControls?.bind(shadow);

    bindAction('collect', () => sendAndRefresh('rh_collect_page_titles'));
    bindAction('read', () => sendAndRefresh('rh_start_reading'));
    bindAction('run-lightning', () => runLightningAction('all'));
    bindAction('run-comments', () => runLightningAction('comments'));
    bindAction('run-chapters', () => runLightningAction('chapters'));
    bindAction('norma-reading-extend', () => extendNormaReadingAction());
    bindAction('norma-check', () => refreshLightningStatus(true));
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
    bindAction('murim-all', () => runMurim(murimRunEverythingHybrid));
    bindAction('murim-refresh', async () => { await loadMurim(); render(true); });
    bindAction('murim-stop', async () => { murimStop = true; await send('rh_murim_server_stop').catch(() => {}); murimLogMsg('Остановка…'); });
    bindAction('murim-raid-all', () => runMurimServer({ autoSquad: true, autoDaily: true, autoRaid: true }));
    bindAction('murim-read', () => runMurim(async () => { await murimReadChapters(); await murimClaimDaily(); }));
    bindAction('murim-daily', () => runMurimServer({ autoDaily: true }));
    bindAction('murim-pvp', () => runMurimServer({ autoPvp: true }));
    bindAction('murim-squad', async () => {
      const result = await runMurimServer({ autoSquad: true });
      const squad = result?.squad;
      if (!squad) return;
      murimLogMsg(squad.complete
        ? `🧠 Умный отряд готов: ${squad.changed ? `изменений ${squad.changed}` : 'уже был собран правильно'}.`
        : '🧠 Умная сборка остановлена безопасно: серверный порядок не подтверждён.');
    });
    bindAction('murim-catacombs-now', () => runMurimServer({ autoCatacombs: true }));
    bindAction('murim-server-run', () => runMurimServer({
      autoSquad: true,
      autoDaily: true,
      autoRaid: true,
      autoPotions: state.settings.murimPotionsAuto === true,
      autoCatacombs: true,
      autoScrolls: state.settings.murimScrollsAuto === true,
      autoPvp: true
    }));
    bindAction('murim-server-smoke', async () => {
      murimBusy = true; render(true);
      try { await send('rh_murim_server_smoke'); murimLogMsg('Проверка API пройдена: все GET-эндпоинты доступны.'); }
      finally { murimBusy = false; await loadMurim().catch(() => {}); render(true); }
    });
    bindAction('murim-server-stop', async () => {
      await send('rh_murim_server_stop');
      await loadMurim().catch(() => {});
      render(true);
    });
    bindAction('murim-server-export', async () => {
      const payload = await send('rh_murim_server_export');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `sailorm-murim-settings-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    });
    for (const button of shadow.querySelectorAll('[data-murim-enhance]')) {
      button.addEventListener('click', async () => {
        const cardId = Number(button.dataset.murimEnhance);
        const minChance = Number(button.dataset.minChance || 100);
        if (minChance < 100 && !confirm('Сервер показывает 95% успеха. При неудаче карта останется в инвентаре, но станет сломанной. Выполнить одну попытку без повторов?')) return;
        const protectedIds = new Set((state.settings.murimEnhanceProtectedIds || []).map(Number));
        protectedIds.add(cardId);
        const protectedList = [...protectedIds];
        state.settings.murimEnhanceProtectedIds = protectedList;
        await send('rh_save_settings', { settings: { murimEnhanceProtectedIds: protectedList, siteOrigin: location.origin } });
        murimBusy = true;
        render(true);
        try {
          const result = await send('rh_murim_server_enhance', { cardId, minChance });
          if (!result?.attempted) murimLogMsg(`Заточка не отправлена: шанс ${result?.card?.chance || 0}% ниже порога ${result?.requiredChance || minChance}%.`);
          else if (result.success) murimLogMsg(`🔨 Заточка успешна: +${result.before.enhancement} → +${result.after.enhancement}, сила ${result.before.power} → ${result.after.power}.`);
          else murimLogMsg(`Заточка не удалась${result.broken ? ' · карта сломана, но не удалена' : ''}.`);
        } catch (error) {
          murimLogMsg(`Заточка: ${error?.message || error}`);
        } finally {
          murimBusy = false;
          await loadMurim().catch(() => {});
          render(true);
        }
      });
    }
    bindAction('murim-clear-log', async () => { murimLog = []; render(true); });
    // Авто-распыл: каталог паков, отметка шаблонов (card_id) под авто-распыл.
    bindAction('murim-dust-clearall', () => { saveMurimDustSet(new Set()); render(true); });
    bindAction('murim-dust-now', () => murimDoDustNow().catch(showError));
    bindAction('murim-dust-retry', async () => {
      murimPools = null;
      murimPoolsError = '';
      await loadMurimPools(true);
      render(true);
    });
    for (const button of shadow.querySelectorAll('[data-murim-dust-more]')) {
      button.addEventListener('click', () => {
        const awId = Number(button.dataset.murimDustMore);
        murimDustVisible[awId] = (Number(murimDustVisible[awId]) || MURIM_DUST_PAGE_SIZE) + MURIM_DUST_PAGE_SIZE;
        render(true);
      });
    }
    for (const cb of shadow.querySelectorAll('[data-murim-dust-card]')) {
      cb.addEventListener('change', () => {
        const id = Number(cb.dataset.murimDustCard);
        const set = murimDustSet();
        if (cb.checked) set.add(id); else set.delete(id);
        saveMurimDustSet(set);
        cb.closest('.mdust-card')?.classList.toggle('sel', cb.checked);
      });
    }
    // Быстрая отметка карт пака: low=F–E, lowd=F–D, none=снять весь пак.
    for (const btn of shadow.querySelectorAll('[data-murim-mark]')) {
      btn.addEventListener('click', () => {
        const [mode, awStr] = String(btn.dataset.murimMark).split(':');
        const aw = Number(awStr);
        const pool = (murimPools && murimPools[aw]) || [];
        const set = murimDustSet();
        const maxRank = mode === 'low' ? MURIM_RANK_ORDER.rank_e : MURIM_RANK_ORDER.rank_d;
        if (mode === 'none') { for (const c of pool) set.delete(c.id); }
        else { for (const c of pool) if (murimRankVal(c) <= maxRank) set.add(c.id); }
        saveMurimDustSet(set);
        render(true);
      });
    }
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
    for (const el of shadow.querySelectorAll('[data-murim-worker-setting]')) {
      el.addEventListener('change', () => {
        const key = el.dataset.murimWorkerSetting;
        const value = key === 'murimCatacombStars' ? Number(el.value) : el.value;
        state.settings[key] = value;
        send('rh_save_settings', { settings: { [key]: value, siteOrigin: location.origin } }).catch(showError);
        murimSyncAuto(null);
        render(true);
      });
    }
    const murimImport = shadow.querySelector('[data-murim-import]');
    if (murimImport) murimImport.addEventListener('change', async () => {
      const file = murimImport.files?.[0];
      if (!file) return;
      try {
        const payload = JSON.parse(await file.text());
        murimWorker = await send('rh_murim_server_import', { payload });
        murimLogMsg('Настройки Murim восстановлены из файла.');
        await loadMurim();
        render(true);
      } catch (error) { showError(error); }
    });
    const promoInputEl = shadow.querySelector('[data-promo-input]');
    if (promoInputEl) {
      promoInputEl.addEventListener('input', () => { promoInput = promoInputEl.value; });
      promoInputEl.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); handleApplyPromo().catch(showError); } });
    }
    // Люди (поиск/друзья/трейд)
    bindAction('people-search', () => peopleSearch().catch(showError));
    bindAction('people-friend', () => peopleFriendRequest().catch(showError));
    bindAction('people-trade', () => peopleOpenTrade().catch(showError));
    bindAction('people-trade-back', () => { peopleView = 'search'; peopleMsg = null; render(true); });
    bindAction('people-send-trade', () => peopleSendTrade().catch(showError));
    for (const el of shadow.querySelectorAll('[data-people-select]')) el.addEventListener('click', () => peopleSelect(el.dataset.peopleSelect));
    for (const el of shadow.querySelectorAll('[data-people-card]')) el.addEventListener('click', () => { const [side, id] = el.dataset.peopleCard.split(':'); peopleToggleCard(side, Number(id)); });
    for (const el of shadow.querySelectorAll('[data-people-loadall]')) el.addEventListener('click', () => peopleLoadAll(el.dataset.peopleLoadall).catch(showError));
    const peopleSortEl = shadow.querySelector('[data-people-sort]');
    if (peopleSortEl) peopleSortEl.addEventListener('change', () => { peopleSort = peopleSortEl.value; render(true); });
    const peopleInputEl = shadow.querySelector('[data-people-input]');
    if (peopleInputEl) {
      peopleInputEl.addEventListener('input', () => { peopleQuery = peopleInputEl.value; });
      peopleInputEl.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); peopleSearch().catch(showError); } });
    }
    const peopleCommentEl = shadow.querySelector('[data-people-comment]');
    if (peopleCommentEl) peopleCommentEl.addEventListener('input', () => { peopleComment = peopleCommentEl.value; });
    bindAction('load-items', () => loadShopItems(premiumCategory));
    bindAction('remove-all-premium', () => removeAllPremium());
    bindAction('farm', () => sendAndRefresh('rh_start_card_farm'));
    bindAction('farm-until-card', () => sendAndRefresh('rh_start_card_farm_until_card'));
    bindAction('scan-inventory', () => sendAndRefresh('rh_scan_card_inventory'));
    bindAction('scan-full-inventory', () => sendAndRefresh('rh_scan_full_inventory'));
    bindAction('stop', () => stopCurrentAction());
    // Под-вкладки «Паки»
    for (const b of shadow.querySelectorAll('[data-packs-sub]')) {
      b.addEventListener('click', () => {
        captureScroll();
        packsSubTab = b.dataset.packsSub;
        render(false);
        if (packsSubTab === 'mine') enterOwnedView('packs').catch(showError);
        if (packsSubTab === 'shop' && !shopDecks.length) shadow.querySelector('[data-action="decks-load"]')?.click();
        if (packsSubTab === 'sniper') refreshSniperCatalog().catch(showError);
      });
    }
    for (const button of shadow.querySelectorAll('[data-sniper-view]')) {
      button.addEventListener('click', () => {
        captureScroll();
        sniperInnerTab = button.dataset.sniperView === 'purchased' ? 'purchased' : 'plan';
        render(false);
        updateSniperCountdowns();
      });
    }
    bindAction('sniper-refresh', () => refreshSniperCatalog(false));
    bindAction('sniper-check', () => refreshSniperCatalog(true));
    const sniperMaster = shadow.querySelector('[data-sniper-master]');
    sniperMaster?.addEventListener('change', async () => {
      sniperMaster.disabled = true;
      try { state = await send('rh_deck_sniper_toggle', { enabled: sniperMaster.checked }); sniperMessage = ''; render(true); }
      catch (error) { sniperMessage = error?.message || String(error); render(true); }
    });
    for (const button of shadow.querySelectorAll('[data-sniper-prepare]')) {
      button.addEventListener('click', async () => {
        if(sniperLoading)return;
        const card = button.closest('[data-sniper-card]');
        const shopItemId = Number(button.dataset.sniperPrepare);
        const profile = currentSniperProfile();
        const deck = (profile.catalog || []).find(item => Number(item.shopItemId) === shopItemId);
        const quantity = Number(card?.querySelector('[data-sniper-qty]')?.value);
        const fixedCost = Number(deck?.cost);
        if (!deck || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 50 || !Number.isSafeInteger(fixedCost) || fixedCost < 0) {
          sniperMessage = 'Укажи количество паков от 1 до 50.'; render(true); return;
        }
        sniperLoading=true;button.disabled=true;
        try{state=await send('rh_deck_sniper_configure',{accountId:myUserId,shopItemId,quantity,maxUnitCost:fixedCost,armed:true});sniperMessage='';}
        catch(error){sniperMessage=error?.message||String(error);}
        finally{sniperLoading=false;render(true);}

      });
    }
    for (const button of shadow.querySelectorAll('[data-sniper-disable]')) {
      button.addEventListener('click', async () => {
        const id = Number(button.dataset.sniperDisable);
        button.disabled = true;
        try {
          state = await send('rh_deck_sniper_configure', { shopItemId: id, armed: false });
          sniperMessage = 'Автопокупка этой колоды снята.';
        } catch (error) { sniperMessage = error?.message || String(error); }
        render(true);
      });
    }
    for (const card of shadow.querySelectorAll('[data-sniper-card]')) {
      const recalc = () => {
        const itemId = String(card.dataset.sniperCard);
        const deck = currentSniperProfile().catalog?.find(item => String(item.shopItemId) === itemId);
        const input = card.querySelector('[data-sniper-qty]');
        const qty = Math.max(1, Math.min(50, Number(input?.value) || 1));
        const total = card.querySelector('[data-sniper-card-total]');
        if (total) total.textContent = (qty * Number(deck?.cost || 0)).toLocaleString('ru-RU');
        for (const quick of card.querySelectorAll('[data-sniper-quick]')) quick.classList.toggle('active', Number(quick.dataset.sniperQuick) === qty);
      };
      const input = card.querySelector('[data-sniper-qty]');
      input?.addEventListener('input', recalc);
      input?.addEventListener('change', () => { input.value = String(Math.max(1, Math.min(50, Number(input.value) || 1))); recalc(); });
      for (const quick of card.querySelectorAll('[data-sniper-quick]')) quick.addEventListener('click', () => {
        if (input) input.value = quick.dataset.sniperQuick; recalc();
      });
      for (const step of card.querySelectorAll('[data-sniper-step]')) step.addEventListener('click', () => {
        if (input) input.value = String(Math.max(1, Math.min(50, (Number(input.value) || 1) + Number(step.dataset.sniperStep || 0)))); recalc();
      });
    }
    bindAction('packs-refresh', () => sendAndRefresh('rh_list_packs'));
    const packSortSelect = shadow.querySelector('[data-pack-sort]');
    if (packSortSelect) packSortSelect.addEventListener('change', () => {
      packSort = String(packSortSelect.value || 'recent-desc');
      render(true);
    });
    for (const image of shadow.querySelectorAll('[data-pack-cover]')) {
      bindPackCoverImage(image);
    }
    bindAction('pack-open', () => startPackOpening(state.settings.selectedDeckId));
    for (const button of shadow.querySelectorAll('[data-pack-preview]')) button.addEventListener('click',()=>{
      const pack=Number(state.packsAccountId)===Number(myUserId)&&state.packs?.find(p=>Number(p.id)===Number(button.dataset.packPreview));
      if(pack)packPreview?.show(pack);
    });
    for (const button of shadow.querySelectorAll('[data-pack-open]')) button.addEventListener('click',()=>startPackOpening(button.dataset.packOpen));
    bindAction('pack-show', async () => {
      if(openingPackId || !state.pendingPack)return;
      const id=Number(state.pendingPack.deckId),owner=Number(myUserId);
      openingPackId=String(id);render(true);
      try {state=await send('rh_open_pack',{deckId:id,accountId:owner});await openSmbpPackModal();}
      catch(error){showError(error);guildToast(String(error?.message||error),false);}
      finally{openingPackId='';render(true);}
    });
    bindAction('pack-close', async () => {
      dismissedPackKey = getPendingPackKey(state?.pendingPack);
      render(true);
    });
    bindAction('pack-confirm', () => sendAndRefresh('rh_choose_pack_card', { cardId: selectedPackCardId }));
    bindAction('decks-load', () => loadShopDecks());
    bindAction('decks-retry', () => loadShopDecks(shopCategory, shopRetryPage));
    bindAction('deck-pool', () => loadShopPool(viewDeckId));
    for (const button of shadow.querySelectorAll('[data-shop-category]')) {
      button.addEventListener('click', () => {
        if (button.dataset.shopCategory !== shopCategory) loadShopDecks(button.dataset.shopCategory, 1);
      });
    }
    for (const button of shadow.querySelectorAll('[data-shop-page]')) {
      button.addEventListener('click', () => loadShopDecks(shopCategory, Number(button.dataset.shopPage)));
    }
    for (const button of shadow.querySelectorAll('[data-shop-deck]')) {
      button.addEventListener('click', () => loadShopPool(button.dataset.shopDeck));
    }
    for (const b of shadow.querySelectorAll('[data-deck-qty]')) {
      b.addEventListener('click', () => { deckBuyQty = Number(b.dataset.deckQty) || 1; render(true); });
    }
    bindAction('deck-buy', async () => {
      const d = shopDecks.find(x => Number(x.id) === Number(deckPool?.id));
      const info = deckBuyInfo(d);
      const canMulti = info.buyable && Number(d?.cost) > 0 && Number(d?.shopItemId) > 0;
      if (!canMulti) {
        // нестандартная валюта (билеты/ивент/подписка) — открываем страницу колоды на сайте
        const id = deckPool?.id || viewDeckId;
        if (id) window.open(`${location.origin}/deck/${id}/open`, '_blank', 'noopener');
        return;
      }
      const qty = DECK_QTYS.includes(deckBuyQty) ? deckBuyQty : 1;
      const total = Number(d.cost) * qty;
      if (!confirm(`Купить ×${qty} «${d.name}» за ${total.toLocaleString('ru-RU')} ⚡?\nПаки добавятся в «Мои паки», открывать отдельно.`)) return;
      deckBuying = true; render(true);
      try {
        // Точная копия запроса сайта: POST /api/v2/shop/buy/{shopItemId}/ {currency:"coins",count}.
        const r = await rhApi(`/api/v2/shop/buy/${d.shopItemId}/`, { method: 'POST', body: { currency: 'coins', count: qty } });
        if (r.ok || r.status === 200 || r.status === 201) {
          await sendAndRefresh('rh_list_packs').catch(() => {});
          deckPool = await send('rh_deck_pool', { deckId: d.id }).catch(() => deckPool);
        } else {
          showError(`Не удалось купить: ${apiErrText(r.data, r.status)}`);
        }
      } catch (e) {
        showError(`Ошибка покупки: ${e.message || e}`);
      } finally {
        deckBuying = false; render(true);
      }
    });
    bindAction('drop-close', async () => {
      dismissAllCardDrops();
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
        dismissAllCardDrops();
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
      let bindings = actionBindings.get(element);
      if (!bindings) { bindings = new Map(); actionBindings.set(element, bindings); }
      const existing = bindings.get(action);
      if (existing) { existing.handler = handler; continue; }
      const binding = { handler, busy: false }; bindings.set(action, binding);
      element.addEventListener('click', () => {
        if (element.disabled || binding.busy) return;
        binding.busy = true;
        Promise.resolve().then(() => binding.handler()).catch(showError).finally(() => { binding.busy = false; });
      });
    }
  }

  async function sendAndRefresh(action, payload = {}) {
    captureScroll();
    state = await send(action, payload);
    render(true, payload.passive === true);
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

  async function runLightningAction(mode, options = {}) {
    captureScroll();
    if (state.running) return;
    state.stopRequested = false;
    state.running = {
      type: 'lightning',
      status: 'starting',
      startedAt: Date.now(),
      done: 0,
      total: 0,
      current: mode === 'comments'
        ? 'Запускаю комментарии…'
        : mode === 'chapters'
          ? 'Подбираю главы для чтения…'
          : 'Запускаю дневную норму…'
    };
    // Show the click before the service worker performs slower account checks.
    render(true);
    try {
      const response = await send('rh_run_lightning', { mode, automatic: options.automatic === true });
      if (response?.running) state = response;
    } catch (error) {
      state.running = null;
      render(true);
      throw error;
    }
    render(true);
    refreshLightningStatus();
  }

  async function extendNormaReadingAction() {
    captureScroll();
    if (state.running) return;
    state.stopRequested = false;
    state.running = { type: 'lightning', status: 'starting', startedAt: Date.now(), done: 0, total: 0,
      current: 'Проверяю начисления и продолжаю чтение…' };
    render(true);
    try {
      const response = await send('rh_norma_reading_extend');
      if (response?.running) state = response;
    } catch (error) {
      state.running = null;
      render(true);
      throw error;
    }
    render(true);
    refreshLightningStatus();
  }

  async function stopCurrentAction() {
    captureScroll();
    if (state.running) {
      state.stopRequested = true;
      state.running.status = 'stopping';
      state.running.current = 'Останавливаю текущий этап…';
      render(true);
    }
    state = await send('rh_stop');
    render(true);

    // Track the actual stop closely instead of waiting for the 3.5-second poll.
    const deadline = Date.now() + 20000;
    while (state.running && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250));
      state = await send('rh_get_state');
      render(true);
    }
    if (localTab === 'chapters') refreshLightningStatus();
  }

  function renderLightningStatusWhenIdle(manual = false) {
    interfaceRenderPending = true;
    if (lightningStatusRenderTimer) { clearTimeout(lightningStatusRenderTimer); lightningStatusRenderTimer = null; }
    if (contextLost || localTab !== 'chapters') return;
    if (isInteracting()) {
      const wait = Math.max(50, Math.min(500, pointerHoldUntil - Date.now() + 20));
      lightningStatusRenderTimer = setTimeout(() => {
        lightningStatusRenderTimer = null;
        renderLightningStatusWhenIdle(manual);
      }, wait);
      return;
    }
    render(true, !manual);
  }

  async function refreshLightningStatus(manual = false) {
    if (lightningStatusRequest) return lightningStatusRequest;
    if (lightningCheckBusy) return;
    lastLightningFetch=Date.now();
    if (manual) {
      lightningCheckBusy = true;
      render(true);
    }
    const request = (async () => {
      try {
        lightningStatus = await send('rh_lightning_status', { force: manual });
        // Периодический фон: сохраняем скролл и не дёргаем рендер во время ввода.
        renderLightningStatusWhenIdle(manual);
      } catch (error) {
        showError(error);
      } finally {
        if (manual) {
          lightningCheckBusy = false;
          renderLightningStatusWhenIdle(true);
        }
      }
    })();
    lightningStatusRequest = request;
    try { await request; } finally { if (lightningStatusRequest === request) lightningStatusRequest = null; }
  }

  // The page only registers eligibility. Alarms in the worker own all retries.
  function startNormaAuto() { normaAutoRegistered = true; normaAutoTick().catch(() => {}); }
  function stopNormaAuto() { normaAutoRegistered = false; }
  let normaAutoRegistered = false;
  let normaAutoChecking = false;
  async function normaAutoTick() {
    if (normaAutoChecking || contextLost || state?.settings?.normaAuto !== true) return;
    normaAutoChecking = true;
    try { await send('rh_norma_auto_tick'); }
    catch (error) { if (!contextLost) console.warn('[SailorM Helper] Авто-норма:', error?.message || error); }
    finally { normaAutoChecking = false; }
  }

  // Register once per enabled transition; there is no page-owned automation timer.
  function normaReconcileAuto() {
    if (!state || !state.settings) return;
    if (state.settings.normaAuto === true && !normaAutoRegistered) startNormaAuto();
    else if (state.settings.normaAuto !== true && normaAutoRegistered) stopNormaAuto();
  }

  async function runLikesAction() {
    captureScroll();
    state = await send('rh_run_likes');
    render(true);
    refreshLikeStatus();
  }

  async function refreshLikeStatus() {
    if(likeStatusRequest)return likeStatusRequest;
    lastLikeFetch=Date.now();
    const request=(async()=>{
    try {
      likeStatus = await send('rh_like_status');
      // Периодический фон: сохраняем скролл и не дёргаем рендер во время ввода.
      if (localTab === 'likes' && !isInteracting()) render(true, true);
    } catch (error) {
      showError(error);
    }
    })();likeStatusRequest=request;try{return await request;}finally{if(likeStatusRequest===request)likeStatusRequest=null;}
  }

  async function loadShopItems(type) {
    const request=++premiumRequest;
    try {
      const data = await send('rh_list_shop_items', { type, pages: 4 });
      if(request!==premiumRequest||premiumCategory!==type)return;
      shopItems = Array.isArray(data?.items) ? data.items : [];
      if(localTab==='premium')render(true);
    } catch (error) {
      if(request===premiumRequest&&premiumCategory===type)showError(error);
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

  function activeHelperTheme() {
    if (helperThemeOverride) return normalizeHelperThemeName(helperThemeOverride);
    return normalizeHelperThemeName(state?.settings?.helperTheme);
  }

  function applyBattlepassTheme() {
    if (!shadow) return;
    let style = shadow.querySelector('#rh-battlepass-theme');
    if (!style) {
      style = document.createElement('style');
      style.id = 'rh-battlepass-theme';
      shadow.appendChild(style);
    }
    const theme = activeHelperTheme();
    const palette = theme === 'light'
      ? { a: '#2563eb', b: '#7c3aed', border: 'rgba(37,99,235,.25)', panel: 'linear-gradient(145deg,rgba(255,255,255,.98),rgba(239,244,255,.96))' }
      : theme === 'aurora'
        ? { a: '#06b6d4', b: '#8b5cf6', border: 'rgba(103,232,249,.25)', panel: 'linear-gradient(145deg,rgba(24,43,68,.94),rgba(39,20,66,.9))' }
        : theme === 'forest'
          ? { a: '#a6d49c', b: '#d5c194', border: 'rgba(189,214,187,.18)', panel: '#1b2c25' }
        : theme === 'black'
          ? { a: '#f8fafc', b: '#94a3b8', border: 'rgba(255,255,255,.16)', panel: 'linear-gradient(145deg,rgba(20,20,22,.98),rgba(8,8,10,.98))' }
          : { a: '#818cf8', b: '#c084fc', border: 'rgba(129,140,248,.25)', panel: 'linear-gradient(145deg,rgba(22,27,47,.96),rgba(29,19,47,.92))' };
    const lightRules = theme === 'light' ? `
      .shell.theme-light .bp-host .smbp-overview-panel { color:#172033 !important; box-shadow:0 12px 30px rgba(30,64,175,.08),inset 0 0 0 1px rgba(255,255,255,.8) !important; }
      .shell.theme-light .bp-host .smbp-overview-panel :is(.smbp-overview-name strong,.smbp-overview-metric strong,.smbp-bp-head strong,.smbp-bp-line strong,.smbp-season-date strong,.smbp-overview-badge-state strong) { color:#172033 !important; }
      .shell.theme-light .bp-host .smbp-overview-panel :is(.smbp-overview-panel-title,.smbp-overview-name span,.smbp-overview-metric span,.smbp-bp-line span,.smbp-overview-badge-state span,.smbp-season-status,.smbp-season-date span,.smbp-season-foot,.smbp-bp-progress-meta) { color:#475569 !important; }
      .shell.theme-light .bp-host .smbp-overview-panel :is(.smbp-overview-name small,.smbp-overview-metric small,.smbp-bp-head small,.smbp-season-date small,.smbp-overview-badge-state small) { color:#64748b !important; }
      .shell.theme-light .bp-host .smbp-overview-panel :is(.smbp-overview-metric,.smbp-bp-line) { background:rgba(248,250,252,.9) !important; border-color:rgba(100,116,139,.2) !important; }
      .shell.theme-light .bp-host .smbp-season-card { background:linear-gradient(135deg,#fff,#f1f5ff) !important; border-color:rgba(37,99,235,.2) !important; }
      .shell.theme-light .bp-host .smbp-season-line { background:#dbe4f0 !important; border-color:#cbd5e1 !important; }
      .shell.theme-light .bp-host .smbp-bp-track { background:#dbe4f0 !important; border-color:#cbd5e1 !important; }
      .shell.theme-light .bp-host .smbp-bp-level { color:#166534 !important; background:#dcfce7 !important; border-color:#86efac !important; }
      .shell.theme-light .bp-host .smbp-overview-avatar { color:#1e3a8a !important; background:linear-gradient(145deg,#dbeafe,#dcfce7) !important; border-color:rgba(37,99,235,.18) !important; }
      .shell.theme-light .bp-host .smbp-badge-icon { color:#1e3a8a !important; background:#eff6ff !important; border-color:rgba(37,99,235,.18) !important; }
      .shell.theme-light .bp-host .smbp-badge-mark { color:#334155 !important; background:#f1f5f9 !important; border-color:#cbd5e1 !important; }
      .shell.theme-light .bp-host .smbp-overview-badge.is-collected .smbp-badge-mark { color:#166534 !important; background:#dcfce7 !important; border-color:#86efac !important; }
      .shell.theme-light .bp-host .smbp-overview-badge.is-missing .smbp-badge-mark { color:#92400e !important; background:#fef3c7 !important; border-color:#fcd34d !important; }
      .shell.theme-light .bp-host :is(.smbp-overview,.smbp-statusbar,.smbp-current,.smbp-log,.smbp-item,.smbp-section,.smbp-daily-exp,.smbp-history,.smbp-queue,.smbp-settings-page-head,.smbp-settings-card,.smbp-settings-switch,.smbp-settings-field,.smbp-settings-preview) { color:#172033 !important; background:#fff !important; border-color:rgba(100,116,139,.22) !important; }
      .shell.theme-light .bp-host :is(.smbp-item,.smbp-section,.smbp-daily-exp,.smbp-history,.smbp-queue,.smbp-settings-page-head,.smbp-settings-card) { box-shadow:0 4px 14px rgba(30,64,175,.045) !important; }
      .shell.theme-light .bp-host :is(.smbp-item-head strong,.smbp-statusbar strong,.smbp-current strong,.smbp-log strong,.smbp-section strong,.smbp-daily-exp strong,.smbp-history-head,.smbp-history-entry strong,.smbp-queue-head,.smbp-queue-item strong,.smbp-settings-page-head strong,.smbp-settings-card strong,.smbp-settings-field label,.smbp-settings-preview strong,.smbp-snapshot-cell strong) { color:#172033 !important; }
      .shell.theme-light .bp-host :is(.smbp-item-head span,.smbp-item-meta,.smbp-item small,.smbp-item-note,.smbp-item-description,.smbp-summary-meta,.smbp-section span,.smbp-statusbar span,.smbp-current span,.smbp-log-entry,.smbp-log-group-title,.smbp-daily-exp span,.smbp-history-entry span,.smbp-history-entry small,.smbp-queue-item,.smbp-settings-page-head span,.smbp-settings-card small,.smbp-settings-switch-copy span,.smbp-settings-state,.smbp-snapshot-cell span,.smbp-snapshot-cell small) { color:#475569 !important; }
      .shell.theme-light .bp-host :is(.smbp-overview,.smbp-item,.smbp-history-entry,.smbp-queue-item,.smbp-snapshot-cell) { background:#f8fafc !important; border-color:rgba(100,116,139,.2) !important; }
      .shell.theme-light .bp-host .smbp-item:hover,
      .shell.theme-light .bp-host .smbp-item-summary:hover { background:#eff6ff !important; border-color:#93c5fd !important; }
      .shell.theme-light .bp-host .smbp-item--ready { background:#eff6ff !important; border-color:#93c5fd !important; }
      .shell.theme-light .bp-host .smbp-item--running { background:#f0fdf4 !important; border-color:#86efac !important; }
      .shell.theme-light .bp-host .smbp-item--error { background:#fef2f2 !important; border-color:#fca5a5 !important; }
      .shell.theme-light .bp-host .smbp-item--manual { background:#fffbeb !important; border-color:#fcd34d !important; }
      .shell.theme-light .bp-host .smbp-item-head span.smbp-progress { color:#1e293b !important; background:#eaf1fb !important; border-color:#cbd5e1 !important; }
      .shell.theme-light .bp-host :is(.smbp-badge,.smbp-chip,.smbp-badge-state) { color:#334155 !important; background:#f1f5f9 !important; border-color:#cbd5e1 !important; }
      .shell.theme-light .bp-host :is(.smbp-badge-exp,.smbp-daily-exp-value) { color:#854d0e !important; background:#fef3c7 !important; border-color:#fcd34d !important; }
      .shell.theme-light .bp-host .smbp-badge-wallet { color:#1d4ed8 !important; background:#eff6ff !important; border-color:#bfdbfe !important; }
      .shell.theme-light .bp-host .smbp-badge-state--running { color:#166534 !important; background:#dcfce7 !important; border-color:#86efac !important; }
      .shell.theme-light .bp-host .smbp-badge-state--error { color:#991b1b !important; background:#fee2e2 !important; border-color:#fca5a5 !important; }
      .shell.theme-light .bp-host .smbp-badge-state--manual { color:#92400e !important; background:#fef3c7 !important; border-color:#fcd34d !important; }
      .shell.theme-light .bp-host :is(.smbp-settings-page input,.smbp-settings-page select,.smbp-settings-page textarea,.smbp-settings-field input,.smbp-settings-field textarea) { color:#172033 !important; background:#fff !important; border-color:#cbd5e1 !important; }
      .shell.theme-light .bp-host :is(.smbp-settings-page select option) { color:#172033 !important; background:#fff !important; }
      .shell.theme-light .bp-host button:not(.smbp-btn-primary):not(.smbp-btn-danger) { color:#172033 !important; background:#f8fafc !important; border:1px solid #cbd5e1 !important; box-shadow:none !important; }
      .shell.theme-light .bp-host button:not(:disabled):not(.smbp-btn-primary):not(.smbp-btn-danger):hover,
      .shell.theme-light .bp-host button:not(:disabled):not(.smbp-btn-primary):not(.smbp-btn-danger):focus-visible { color:#172033 !important; background:#eaf1ff !important; border-color:#93c5fd !important; box-shadow:0 0 0 3px rgba(37,99,235,.14) !important; opacity:1 !important; }
      .shell.theme-light .bp-host button:disabled { color:#64748b !important; background:#e9eef7 !important; border-color:#cbd5e1 !important; opacity:1 !important; cursor:not-allowed !important; }
      .shell.theme-light .bp-host :is(.smbp-btn-primary,.smbp-inline-run-btn),
      .shell.theme-light .bp-host :is(.smbp-btn-primary,.smbp-inline-run-btn):hover,
      .shell.theme-light .bp-host :is(.smbp-btn-primary,.smbp-inline-run-btn):focus-visible { color:#fff !important; background:linear-gradient(135deg,#2563eb,#7c3aed) !important; border-color:transparent !important; box-shadow:0 5px 14px rgba(37,99,235,.22) !important; }
      .shell.theme-light .bp-host .smbp-btn-danger,
      .shell.theme-light .bp-host .smbp-btn-danger:hover { color:#991b1b !important; background:#fef2f2 !important; border-color:#fca5a5 !important; }
      .shell.theme-light .bp-host :is(.smbp-nav-link,.smbp-nav-link:hover) { color:#334155 !important; background:#f8fafc !important; }
      .shell.theme-light .bp-host .smbp-nav-link.is-active { color:#1d4ed8 !important; background:#dbeafe !important; border:1px solid #93c5fd !important; }
      .shell.theme-light .bp-host .smbp-log-entry--plan { color:#854d0e !important; }
    ` : '';
    style.textContent = `
      .shell.theme-${theme} .bp-host .smbp-overview-panel,
      .shell.theme-${theme} .bp-host .smbp-item,
      .shell.theme-${theme} .bp-host .smbp-section,
      .shell.theme-${theme} .bp-host .smbp-daily-exp,
      .shell.theme-${theme} .bp-host .smbp-history,
      .shell.theme-${theme} .bp-host .smbp-queue,
      .shell.theme-${theme} .bp-host .smbp-overview-card,
      .shell.theme-${theme} .bp-host .smbp-overview-tile { background:${palette.panel} !important; border-color:${palette.border} !important; }
      .shell.theme-${theme} .bp-host .smbp-btn-primary,
      .shell.theme-${theme} .bp-host .smbp-inline-run-btn { background:linear-gradient(135deg,${palette.a},${palette.b}) !important; border-color:${palette.border} !important; }
      .shell.theme-${theme} .bp-host .smbp-bp-fill,
      .shell.theme-${theme} .bp-host .smbp-season-line > i,
      .shell.theme-${theme} .bp-host .smbp-progress > i { background:linear-gradient(90deg,${palette.a},${palette.b}) !important; }
      .shell.theme-${theme} .bp-host .smbp-season-card { border-color:${palette.border} !important; }
      .shell.theme-${theme} .bp-host .smbp-season-status-dot { background:${palette.a} !important; box-shadow:0 0 10px ${palette.a}99 !important; }
      .shell.theme-${theme} .bp-host .smbp-season-remaining { color:${palette.a} !important; }
      .shell.theme-${theme} .bp-host.smbp-body[data-page="rewards"] .smbp-section::before { background:linear-gradient(${palette.a},${palette.b}) !important; box-shadow:0 0 10px ${palette.a}66 !important; }
      .shell.theme-${theme} .bp-host .smbp-overview,
      .shell.theme-${theme} .bp-host .smbp-statusbar,
      .shell.theme-${theme} .bp-host .smbp-current,
      .shell.theme-${theme} .bp-host .smbp-log,
      .shell.theme-${theme} .bp-host .smbp-body[data-page="tasks"] .smbp-item,
      .shell.theme-${theme} .bp-host .smbp-body[data-page="tasks"] .smbp-item-summary { background:${palette.panel} !important; border-color:${palette.border} !important; }
      .shell.theme-${theme} .bp-host .smbp-body[data-page="tasks"] .smbp-btn-secondary { background:rgba(15,17,35,.52) !important; border-color:${palette.border} !important; }
      .shell.theme-${theme} .bp-host .smbp-body[data-page="tasks"] .smbp-item::before { background:linear-gradient(${palette.a},${palette.b}) !important; }
      .shell.theme-${theme} .bp-host .smbp-statusbar--running,
      .shell.theme-${theme} .bp-host .smbp-statusbar--done { background:linear-gradient(90deg,${palette.a}22,${palette.b}18) !important; border-color:${palette.border} !important; }
      ${lightRules}
    `;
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
        --switch-a: #3b82f6;
        --switch-b: #60a5fa;
        --switch-glow: rgba(59,130,246,.34);
        --switch-off: #262936;
        --switch-border: rgba(148,163,184,.34);
        --switch-knob: #e8eef8;
        position: fixed;
        z-index: 2147483647;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        --sidebar-w: 246px;
        width: min(1080px, calc(100vw - 40px));
        height: min(800px, calc(100vh - 40px));
        display: grid;
        grid-template-columns: var(--sidebar-w) minmax(0, 1fr);
        overflow: hidden;
        border: 1px solid rgba(59, 130, 246, .5);
        border-radius: 18px;
        background: #16171c;
        box-shadow: 0 30px 100px rgba(0,0,0,.58), 0 0 26px rgba(59, 130, 246, .13);
        font-size: 13px;
        line-height: 1.45;
        transition: grid-template-columns .22s ease;
      }
      .sidebar {
        min-height: 0;
        overflow: hidden;
        display: grid;
        grid-template-rows: auto minmax(0, 1fr);
        border-right: 1px solid #27272a;
        background: #131416;
        padding: 14px;
        transition: padding .22s ease;
      }
      /* collapsed rail: only icons; the window keeps its size, workspace fills the freed width */
      .shell.collapsed { --sidebar-w: 58px; }
      .sidebar.collapsed { padding: 10px 5px; }
      .sidebar.collapsed .brand { grid-template-columns: 1fr; gap: 0; justify-items: center; padding-bottom: 10px; position: relative; }
      .sidebar.collapsed .brand-mark { display: none; }
      .sidebar.collapsed .brand-copy { display: none; }
      .sidebar.collapsed .close { display: none; }
      .sidebar.collapsed .collapse { position: static; width: 40px; height: 40px; padding: 0; border-radius: 12px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); }
      .sidebar.collapsed .collapse:hover { background: rgba(255,255,255,.09); border-color: rgba(255,255,255,.16); }
      .sidebar.collapsed .side-label { display: none; }
      .sidebar.collapsed .sub-status { display: none; }
      .sidebar.collapsed .nav-copy { display: none; }
      .sidebar.collapsed .nav-chevron { display: none; }
      .sidebar.collapsed .side-subnav { display: none; }
      .sidebar.collapsed .side-nav-group { display: flex; justify-content: center; margin: 0 0 6px; }
      .sidebar.collapsed .side-tab {
        width: 40px; height: 40px; min-height: 40px; padding: 0; justify-content: center;
        border-radius: 12px; gap: 0;
        background: transparent!important;
      }
      .sidebar.collapsed .side-tab .nav-icon { width:22px; height:22px; flex:0 0 22px; background:transparent!important; border-color:transparent!important; box-shadow:none!important; }
      .sidebar.collapsed .nav-icon-svg { width: 22px; height: 22px; }
      .collapse {
        width: 26px; height: 26px; padding: 0; border-radius: 8px;
        border: 1px solid #27272a; background: #1a1b1f; color: #cdd6e6;
        font-size: 14px; line-height: 1; cursor: pointer;
      }
      .collapse:hover { background: #23252a; color: #fff; }
      .sidebar-scroll { min-height: 0; overflow: auto; overflow-x: hidden; padding-top: 1px; }
      .brand {
        display: grid;
        grid-template-columns: 42px 1fr 26px 26px;
        gap: 10px 8px;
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
        width: 26px;
        height: 26px;
        padding: 0;
        border-radius: 8px;
      }
      .side-group { margin-top: 14px; }
      .side-nav-group { position: relative; }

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
        position: relative;
        width: 100%;
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 44px;
        margin-bottom: 4px;
        padding: 7px 10px;
        text-align: left;
        border-radius: 10px;
        border: 1px solid transparent;
        background: transparent;
        box-shadow: none;
        transform: none;
        transition: background .12s ease, border-color .12s ease, color .12s ease;
      }
      .side-nav-group { position:relative; display:grid; min-width:0; margin:0 0 4px; }
      .side-nav-group > .side-tab { margin:0; }
      .nav-icon { width:28px; height:28px; flex:0 0 28px; display:grid; place-items:center; border-radius:8px; color:var(--ui-muted); background:transparent; }
      .nav-icon-svg { width:19px; height:19px; display:block; pointer-events:none; }
      .nav-copy { min-width:0; flex:1; }
      .nav-chevron { margin-left:auto; color:var(--ui-muted); font-size:20px; font-style:normal; line-height:1; transition:transform .16s ease; }
      .side-nav-group.expanded .nav-chevron, .side-tab[aria-expanded="true"] .nav-chevron { transform:rotate(90deg); color:var(--ui-accent); }
      .side-subnav { display:grid; gap:3px; margin:-1px 0 7px 24px; padding:3px 0 4px 12px; border-left:1px solid var(--ui-line); overflow:hidden; }
      .side-subtab { display:flex; align-items:center; width:100%; min-height:35px; margin:0; padding:7px 9px; border:1px solid transparent; border-radius:8px; color:var(--ui-muted); background:transparent; text-align:left; font-size:13px; font-weight:600; line-height:1.3; box-shadow:none; transform:none; }
      .side-subtab:hover { color:var(--ui-text); background:color-mix(in srgb,var(--ui-accent) 5%,transparent); transform:none; }
      .side-subtab.active { color:var(--ui-text); border-color:color-mix(in srgb,var(--ui-accent) 22%,transparent); background:color-mix(in srgb,var(--ui-accent) 11%,transparent); box-shadow:none; }
      .side-tab b { display: block; color: inherit; font-size:14px; font-weight:650; line-height:1.3; }
      .side-tab:hover { background: rgba(255,255,255,.05); border-color: rgba(255,255,255,.08); transform:none; }
      .side-tab.active {
        border-color: color-mix(in srgb,var(--ui-accent) 30%,transparent);
        background: color-mix(in srgb,var(--ui-accent) 12%,transparent);
        box-shadow: none;
      }
      .side-tab.active .nav-icon { color: var(--ui-text); background: color-mix(in srgb,var(--ui-accent) 8%,transparent); }
      .side-tab.active::before { display: none; }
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
      button { padding: 9px 12px; cursor: pointer; font-weight: 700; transition: background .14s ease, border-color .14s ease, color .14s ease, box-shadow .14s ease; }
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
      .stat-box { padding: 13px; min-height: 90px; display: flex; flex-direction: column; }
      .stat-box b { display: block; margin: 5px 0 3px; color: #fafafa; font-size: 22px; font-weight: 800; }
      .stat-box small { min-height: 14px; }
      .ll-log { display: flex; flex-wrap: wrap; gap: 4px 6px; max-height: 148px; overflow-y: auto; }
      .ll-row { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; color: #9db1d6; background: rgba(59,130,246,.07); border: 1px solid rgba(59,130,246,.16); }
      .ll-row b { color: #dbe4f5; font-weight: 600; }
      .ll-row i { font-style: normal; font-size: 11px; }
      .ll-row .ll-amt { color: #6ee7a0; }
      .ll-row .ll-amt.neg { color: #fca5a5; }
      .stat-bar { margin-top: auto; height: 5px; border-radius: 3px; background: rgba(255,255,255,.08); overflow: hidden; }
      .stat-bar i { display: block; height: 100%; width: 0; border-radius: 3px; background: linear-gradient(90deg, #3b82f6, #60a5fa); transition: width .5s cubic-bezier(.4,0,.2,1); }
      .stat-box.done { border-color: rgba(34,197,94,.4); }
      .stat-box.done .stat-bar i { background: linear-gradient(90deg, #16a34a, #22c55e); }
      .stat-box.done small { color: #4ade80; }
      .stat-box.accent { background: linear-gradient(135deg, rgba(59,130,246,.16), rgba(59,130,246,.03)); border-color: rgba(59,130,246,.35); }
      .stat-box.accent b { color: #dbeafe; }
      .now {
        display: flex;
        flex-direction: column;
        gap: 9px;
        padding: 13px 15px;
        margin-bottom: 14px;
        background: linear-gradient(135deg, rgba(59,130,246,.14), rgba(59,130,246,.03));
        border-color: rgba(59,130,246,.38);
      }
      .now-head { display: flex; align-items: center; gap: 9px; }
      .now-head b { color: #f7f9ff; font-size: 14px; font-weight: 800; }
      .now-pct { margin-left: auto; font-size: 12px; font-weight: 700; font-style: normal; color: #93c5fd; }
      .now-pct.dim { opacity: .75; }
      .now-eta { margin-left: auto; font-size: 11px; font-weight: 700; font-style: normal; color: #f59e0b; }
      .now-cur { color: #aab5c7; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .now-dot { width: 9px; height: 9px; border-radius: 50%; background: #3b82f6; flex: none; animation: nowPulse 1.4s ease-out infinite; }
      @keyframes nowPulse { 0% { box-shadow: 0 0 0 0 rgba(59,130,246,.55); } 70% { box-shadow: 0 0 0 7px rgba(59,130,246,0); } 100% { box-shadow: 0 0 0 0 rgba(59,130,246,0); } }
      .now-bar { height: 6px; border-radius: 4px; background: rgba(255,255,255,.09); overflow: hidden; }
      .now-bar i { display: block; height: 100%; border-radius: 4px; background: linear-gradient(90deg, #3b82f6, #60a5fa); transition: width .5s cubic-bezier(.4,0,.2,1); }
      .now-bar.indet i { width: 35%; animation: nowIndet 1.15s ease-in-out infinite; }
      @keyframes nowIndet { 0% { margin-left: -35%; } 100% { margin-left: 100%; } }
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
      .visual-kicker { display:inline-block; margin-bottom:5px; color:#93c5fd; font-size:9.5px; font-weight:900; letter-spacing:.1em; }
      .visual-online-panel, .visual-guild-panel { position:relative; overflow:hidden; }
      .visual-online-panel::after, .visual-guild-panel::after { content:""; position:absolute; pointer-events:none; width:150px; height:150px; border-radius:50%; right:-65px; top:-80px; background:radial-gradient(circle,rgba(96,165,250,.17),transparent 66%); }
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
      .people-hits { display: flex; flex-direction: column; gap: 6px; max-height: 320px; overflow-y: auto; }
      .people-hit { display: flex; align-items: center; gap: 10px; padding: 8px 11px; border-radius: 10px; background: #1a1b20; border: 1px solid #27272a; cursor: pointer; text-align: left; color: inherit; }
      .people-hit:hover { border-color: #3b82f6; }
      .people-hit.sel { border-color: #3b82f6; background: rgba(59,130,246,.12); }
      .people-hit img { width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex: none; background: #27272a; }
      .people-hit b { font-size: 13px; } .people-hit small { display: block; color: #9ca3af; font-size: 11px; }
      .people-prem { margin-left: auto; font-size: 10px; font-weight: 700; color: #fbbf24; border: 1px solid rgba(251,191,36,.4); border-radius: 6px; padding: 1px 6px; }
      .people-prof-head { display: flex; gap: 14px; align-items: center; margin-top: 6px; }
      .people-avatar-wrap { position: relative; width: 72px; height: 72px; flex: none; }
      .people-avatar { width: 72px; height: 72px; border-radius: 50%; object-fit: cover; background: #27272a; }
      .people-frame { position: absolute; inset: -10px; width: calc(100% + 20px); height: calc(100% + 20px); pointer-events: none; }
      .people-name { font-size: 16px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
      .people-tag { color: #9ca3af; font-size: 12px; margin: 2px 0; }
      .people-open { text-decoration: none; display: inline-flex; align-items: center; }
      .trade-grids { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
      .trade-col-h { font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px; }
      .trade-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(60px, 1fr)); gap: 6px; max-height: 300px; overflow-y: auto; padding: 2px; }
      .trade-card { position: relative; padding: 0; border: 2px solid #27272a; border-radius: 8px; overflow: hidden; cursor: pointer; background: #1a1b20; aspect-ratio: 2/3; }
      .trade-card img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .trade-card.sel { border-color: #3b82f6; box-shadow: 0 0 0 2px rgba(59,130,246,.4); }
      .trade-card.sel::after { content: '✓'; position: absolute; top: 2px; right: 4px; color: #fff; background: #3b82f6; border-radius: 50%; width: 16px; height: 16px; font-size: 11px; line-height: 16px; text-align: center; }
      .trade-rank { position: absolute; bottom: 2px; left: 3px; font-size: 10px; font-weight: 700; color: #fff; text-shadow: 0 1px 2px #000; }
      .people-comment { width: 100%; margin-top: 8px; resize: vertical; }
      .trade-sort-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; font-size: 12px; color: #cbd5e1; }
      .trade-sort-row select { padding: 5px 8px; border-radius: 8px; background: #1a1b20; color: #e5e7eb; border: 1px solid #333844; font-size: 12px; }
      .trade-loadall { font-size: 12px; }
      @media (max-width: 560px) { .trade-grids { grid-template-columns: 1fr; } }
      .promo-hist-list { display: flex; flex-direction: column; gap: 3px; max-height: 360px; overflow-y: auto; }
      .promo-hist-row { display: flex; align-items: center; gap: 10px; padding: 8px 11px; border-radius: 9px; background: #1a1b20; border: 1px solid #27272a; }
      .promo-hist-row.ok { border-color: rgba(34,197,94,.35); }
      .promo-hist-row.err { border-color: rgba(239,68,68,.3); }
      .promo-hist-code { font-weight: 700; font-size: 13px; letter-spacing: .03em; flex: 0 0 auto; }
      .promo-hist-msg { font-size: 12px; color: rgba(255,255,255,.6); flex: 1 1 auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .promo-hist-time { font-size: 11px; color: rgba(255,255,255,.4); flex: 0 0 auto; white-space: nowrap; }
      .promo-hist-row, .mrow, .mlog-row { transition: border-color .14s ease, background .14s ease; }
      .promo-hist-row:hover, .mrow:hover, .mlog-row:hover { border-color: rgba(59,130,246,.32); }
      .mstats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
      .mstat { display: flex; flex-direction: column; gap: 3px; padding: 11px 13px; border-radius: 12px; background: #1a1b20; border: 1px solid #27272a; }
      .mstat span { font-size: 11px; color: rgba(255,255,255,.55); }
      .mstat b { font-size: 20px; font-weight: 800; color: #fafafa; }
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
      .mslot { position: relative; aspect-ratio: 3/4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; border-radius: 10px; background: #16171c; border: 1px dashed #34343a; color: rgba(255,255,255,.4); font-size: 12px; padding: 4px; overflow: hidden; }
      .mslot.filled { border-style: solid; border-color: rgba(59,130,246,.55); background: #0f1013; padding: 0; }
      .mslot.filled img, .mslot.filled video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
      .mslot-strip { position: absolute; left: 0; right: 0; bottom: 0; height: 46%; background: linear-gradient(to top, rgba(0,0,0,.82), rgba(0,0,0,0)); z-index: 1; }
      .mslot-star { position: absolute; top: 4px; left: 5px; z-index: 2; font-size: 11px; font-weight: 800; color: #fcd34d; text-shadow: 0 1px 3px #000; }
      .mslot-enh { position: absolute; top: 4px; right: 5px; z-index: 2; font-size: 11px; font-weight: 800; color: #86efac; text-shadow: 0 1px 3px #000; }
      .mslot-rank { position: absolute; bottom: 3px; left: 5px; z-index: 2; font-size: 11px; font-weight: 800; color: #fff; text-shadow: 0 1px 3px #000; }
      .mslot-power { position: absolute; bottom: 3px; right: 5px; z-index: 2; font-size: 12px; font-weight: 800; color: #fff; text-shadow: 0 1px 3px #000; }
      .mslot-pos { font-size: 10px; color: rgba(255,255,255,.4); }
      .mslot-empty { font-size: 11px; color: rgba(255,255,255,.3); }
      .mlog-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border-radius: 7px; background: #1a1b20; border: 1px solid #27272a; font-size: 12px; }
      .mlog-row small { font-size: 10px; color: rgba(255,255,255,.4); flex: 0 0 auto; }
      .mmode { display: flex; align-items: center; gap: 8px; margin: 8px 0 2px; font-size: 12px; }
      .mmode span { color: rgba(255,255,255,.6); flex: 0 0 auto; }
      .mmode select { flex: 1 1 auto; min-width: 0; padding: 6px 9px; border-radius: 9px; background: #1a1b20; border: 1px solid #27272a; color: #fff; font: inherit; font-size: 12px; }
      .mmode select:focus { outline: none; border-color: rgba(59,130,246,.6); }
      .mswitch { display: inline-flex; align-items: center; gap: 9px; cursor: pointer; user-select: none; font-size: 12px; margin: 10px 0 2px; padding: 8px 12px; border-radius: 10px; background: #1a1b20; border: 1px solid #27272a; transition: border-color .14s ease, background .14s ease; }
      .mswitch .mswitch-track { width: 36px; height: 20px; border-radius: 999px; background: #3a3a42; position: relative; transition: background .15s; flex: 0 0 auto; }
      .mswitch .mswitch-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; }
      .mswitch.on { border-color: rgba(59,130,246,.5); }
      .mswitch.on .mswitch-track { background: #3b82f6; }
      .mswitch.on .mswitch-track::after { transform: translateX(16px); }
      .mswitch b { color: rgba(255,255,255,.55); }
      .mswitch.on b { color: #93c5fd; }
      .mflags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
      .mflag { font-size: 11px; padding: 3px 9px; border-radius: 999px; border: 1px solid #34343a; color: rgba(255,255,255,.5); background: #1a1b20; }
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
        gap: 11px;
        color: #dbe4f1;
        margin-top: 9px;
        cursor: pointer;
      }
      .check input, input[type=checkbox], input[type=radio] { width: auto; accent-color: #3b82f6; }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]) {
        appearance: none;
        -webkit-appearance: none;
        width: 44px !important;
        min-width: 44px;
        height: 24px !important;
        min-height: 24px;
        flex: 0 0 44px;
        margin: 0;
        padding: 0;
        border: 1px solid var(--switch-border);
        border-radius: 999px;
        background:
          radial-gradient(circle at 11px 50%, var(--switch-knob) 0 7px, transparent 7.6px),
          var(--switch-off);
        box-shadow: inset 0 1px 3px rgba(0,0,0,.34);
        cursor: pointer;
        transition: background .18s ease, border-color .18s ease, box-shadow .18s ease, filter .18s ease;
      }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]):checked {
        border-color: color-mix(in srgb, var(--switch-a) 75%, white 12%);
        background:
          radial-gradient(circle at calc(100% - 11px) 50%, #fff 0 7px, transparent 7.6px),
          linear-gradient(135deg, var(--switch-a), var(--switch-b));
        box-shadow: 0 0 0 1px color-mix(in srgb, var(--switch-a) 26%, transparent), 0 0 14px var(--switch-glow), inset 0 1px rgba(255,255,255,.22);
      }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]):hover { filter: brightness(1.12); }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]):focus-visible { outline: 2px solid var(--switch-a); outline-offset: 3px; }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]):disabled { opacity: .46; cursor: default; filter: grayscale(.25); }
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
      /* ===== «Мои паки» — плитки ===== */
      .pack-summary-row { display: flex; align-items: end; justify-content: space-between; gap: 12px; margin-top: 12px; }
      .pack-stat { margin: 0; padding: 8px 11px; border-radius: 10px; font-size: 12px; color: #cdd6e6; background: rgba(255,255,255,.045); border: 1px solid rgba(255,255,255,.07); }
      .pack-stat b { color: #fff; }
      .pack-sort { display: flex; align-items: center; gap: 8px; color: #aebad0; font-size: 11px; font-weight: 750; }
      .pack-sort select { min-width: 190px; height: 36px; margin: 0; padding: 0 34px 0 11px; border-radius: 10px; font-size: 12px; }
      .pack-grid { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 22px 16px; }
      .shop-categories, .shop-pagination { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; margin: 16px 0; }
      .shop-categories > button { flex: 1 1 120px; }
      .shop-status { font-size: 12px; opacity: .75; }
      .shop-pack-grid { margin-top: 20px; }
      .shop-pack.is-selected .pack-cover { filter: drop-shadow(0 0 10px var(--accent, #c765dd)); }
      .shop-pack .pack-tile-copy span { white-space: normal; overflow-wrap: anywhere; }
      .shop-pack .pack-open-btn { white-space: normal; min-height: 38px; font-size: 12px; }
      .pack-tile {
        position: relative; min-width: 0; display: grid; grid-template-rows: auto 1fr auto; gap: 8px; padding: 0 4px 8px;
        border: 0; border-radius: 0; text-align: center; overflow: visible; background: transparent; box-shadow: none;
      }
      .pack-cover { position: relative; width: 100%; aspect-ratio: 1; overflow: visible; background: transparent; }
      .pack-cover::after { content: ''; position: absolute; left: 19%; right: 19%; bottom: 5%; height: 7%; border-radius: 50%; pointer-events: none; background: rgba(0,0,0,.22); filter: blur(10px); }
      .pack-cover img { position: relative; z-index: 1; width: 100%; height: 100%; display: block; object-fit: contain; color: transparent; background: transparent; filter: drop-shadow(0 10px 10px rgba(0,0,0,.2)); transition: transform .22s ease, filter .22s ease; }
      .pack-tile:hover .pack-cover img { transform: translateY(-4px) rotate(-1deg); filter: drop-shadow(0 15px 14px rgba(0,0,0,.3)); }
      .pack-cover-fallback { position: absolute; z-index: 2; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: inherit; text-align: center; }
      .pack-cover-fallback b { font-size: clamp(10px, 1.2vw, 13px); font-weight: 750; }
      .pack-cover-fallback button { font-size: 11px; padding: 5px 10px; }
      .pack-empty-shape { width: 35%; aspect-ratio: 2 / 3; border: 1px dashed currentColor; border-radius: 8px; transform: rotate(-12deg); opacity: .25; }
      .pack-cover:not(.is-fallback) .pack-cover-fallback { display: none; }
      .pack-cover.is-fallback img { display: none; }
      .pack-cover.is-retrying::before { content: ''; position: absolute; z-index: 2; left: calc(50% - 12px); top: calc(50% - 12px); width: 24px; height: 24px; border: 2px solid rgba(255,255,255,.2); border-top-color: currentColor; border-radius: 50%; animation: spin .75s linear infinite; }
      .pack-tile-cnt {
        position: absolute; z-index: 3; top: 6px; right: 6px; min-width: 32px; padding: 4px 9px; border-radius: 999px;
        font-size: 12px; font-weight: 850; text-align: center; color: inherit; background: rgba(127,127,150,.12); border: 1px solid rgba(160,145,175,.24); backdrop-filter: blur(8px);
      }
      .pack-level { position: absolute; z-index: 3; left: 50%; bottom: 0; transform: translateX(-50%); max-width: calc(100% - 16px); padding: 3px 7px; border-radius: 6px; color: inherit; background: rgba(127,127,150,.12); font-size: 9px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .pack-tile-copy { min-width: 0; display: grid; gap: 4px; padding: 0 2px; }
      .pack-tile-copy b { font-size: clamp(12px, 1.35vw, 15px); color: inherit; line-height: 1.35; overflow-wrap: anywhere; }
      .pack-tile-copy span { color: inherit; opacity: .55; font-size: 10px; line-height: 1.35; }
      .pack-tile .pack-open-btn { width: 85%; justify-self: center; margin: 0; padding: 8px; border-radius: 10px; }
      @media (max-width: 780px) {
        .pack-grid { grid-template-columns: repeat(2, minmax(0,1fr)); }
        .pack-summary-row { align-items: stretch; flex-direction: column; }
        .pack-sort { justify-content: space-between; }
        .pack-sort select { min-width: 0; flex: 1; }
      }
      @media (prefers-reduced-motion: reduce) { .pack-cover img { transition: none; } .pack-tile:hover .pack-cover img { transform: none; } }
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
      /* Мульти-покупка колоды: выбор количества */
      .deck-qty { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
      .deck-qty-lbl { font-size: 12px; color: #9fb0cc; margin-right: 2px; }
      .deck-qty-btn {
        width: auto; margin: 0; padding: 5px 12px; border-radius: 9px; cursor: pointer; font-size: 12px; font-weight: 800;
        color: #cdd6e6; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12);
      }
      .deck-qty-btn.active { color: #fff; background: rgba(59,130,246,.9); border-color: rgba(59,130,246,.9); }
      .deck-qty-btn:disabled { opacity: .4; cursor: not-allowed; }
      .deck-qty-total { margin-left: 4px; font-size: 12px; color: #cdd6e6; }
      .deck-qty-total b { color: #ffd76a; font-size: 13px; }
      .deck-buy-actions { display: flex; margin: 2px 0 4px; }
      .deck-buy-actions .buy-btn { margin-left: 0; width: 100%; }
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
      /* Авто-распыл — каталог паков */
      .mpack { margin-top: 12px; }
      .mpack-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 6px; }
      .mpack-head b { color: #f3f6ff; font-size: 14px; font-weight: 800; }
      .mpack-meta { color: #9aa6ba; font-size: 11px; }
      .mpack-actions { display: flex; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; }
      button.ghost.tiny { width: auto; margin: 0; padding: 4px 10px; font-size: 11px; font-weight: 700; border-radius: 8px; }
      .mdust-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 7px; padding: 2px;
      }
      .mdust-card {
        position: relative; display: block; cursor: pointer; border-radius: 10px; overflow: hidden;
        border: 2px solid rgba(255,255,255,.08); background: rgba(255,255,255,.04);
        transition: border-color .12s, transform .08s;
      }
      .mdust-card:hover { transform: translateY(-1px); border-color: rgba(255,255,255,.2); }
      .mdust-card.sel { border-color: #f87171; box-shadow: 0 0 0 1px rgba(248,113,113,.5) inset; }
      .mdust-card input { position: absolute; top: 5px; left: 5px; z-index: 3; width: 16px; height: 16px; accent-color: #f87171; cursor: pointer; }
      .mdust-thumb { position: relative; width: 100%; aspect-ratio: 3 / 4; background: rgba(0,0,0,.3); }
      .mdust-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .mdust-placeholder {
        position: absolute; inset: 0; display: grid; place-items: center;
        color: rgba(255,255,255,.72); font-size: 22px; font-weight: 900;
        background: linear-gradient(145deg, rgba(59,130,246,.22), rgba(168,85,247,.22));
      }
      .mdust-card.sel .mdust-thumb::after {
        content: ''; position: absolute; inset: 0; background: rgba(248,113,113,.22);
      }
      .mdust-rank {
        position: absolute; top: 4px; right: 4px; z-index: 2; padding: 1px 5px; border-radius: 6px;
        font-size: 10px; font-weight: 900; color: #fff; background: rgba(0,0,0,.62);
      }
      .mdust-rank.rk-s { background: #f59e0b; color: #1a1200; }
      .mdust-rank.rk-a { background: #a855f7; }
      .mdust-rank.rk-b { background: #3b82f6; }
      .mdust-have {
        position: absolute; bottom: 4px; left: 4px; z-index: 2; padding: 1px 6px; border-radius: 6px;
        font-size: 11px; font-weight: 800; color: #a7f3d0; background: rgba(0,0,0,.68);
      }
      .empty.small { padding: 8px 10px; font-size: 12px; }
      /* ===== Единый сегмент-контрол под-вкладок — тот же вид, что у Senkuro ===== */
      .sub-tabs, .inv-cards-tabs, .settings-tabs {
        display: inline-flex; flex-wrap: nowrap; gap: 3px; width: fit-content; max-width: 100%;
        margin: 0 0 12px; padding: 3px; overflow-x: auto; scrollbar-width: thin;
        border-radius: 10px; background: var(--ui-sidebar, rgba(255,255,255,.04)); border: 1px solid var(--ui-line, #27272a);
      }
      .sub-tab, .inv-cards-tab, .settings-sub {
        display: inline-flex; align-items: center; justify-content: center; gap: 7px;
        width: auto; flex: 0 0 auto; min-height: 34px; margin: 0; padding: 7px 12px; border-radius: 8px; cursor: pointer;
        font-size: 13px; font-weight: 600; color: var(--ui-muted, #aab6cf); white-space: nowrap;
        background: transparent; border: 1px solid transparent; box-shadow: none; transform: none;
        transition: background .12s ease, color .12s ease, border-color .12s ease;
      }
      .sub-tab:hover, .inv-cards-tab:hover, .settings-sub:hover { color: var(--ui-text, #eef2fb); background: color-mix(in srgb,var(--ui-accent) 5%,transparent); transform: none; }
      .sub-tab.active, .inv-cards-tab.active, .settings-sub.active {
        color: var(--ui-text, #fff); background: color-mix(in srgb,var(--ui-accent) 14%,transparent);
        border-color: color-mix(in srgb,var(--ui-accent) 25%,transparent); box-shadow: none;
      }
      .guild-side-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
      /* ===== Визуал → карточка гильдии ===== */
      .guild-card { padding: 0; overflow: hidden; }
      .g-banner { position: relative; min-height: 104px; background: #1a1b20 center/cover no-repeat; display: flex; align-items: flex-end; }
      .g-banner-grad { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(16,17,22,.15) 0%, rgba(16,17,22,.86) 100%); }
      .g-head { position: relative; display: flex; align-items: flex-end; gap: 12px; padding: 12px 14px; width: 100%; }
      .g-avatar { width: 60px; height: 60px; border-radius: 14px; object-fit: cover; border: 2px solid rgba(255,255,255,.18); background: #27272a; flex: none; box-shadow: 0 6px 18px rgba(0,0,0,.4); }
      .g-title { min-width: 0; }
      .g-name { font-weight: 900; font-size: 16px; color: #f4f7ff; line-height: 1.2; text-shadow: 0 2px 8px rgba(0,0,0,.6); overflow: hidden; text-overflow: ellipsis; }
      .g-sub { font-size: 12px; color: #cdd6ea; margin-top: 3px; text-shadow: 0 1px 6px rgba(0,0,0,.6); }
      .g-sub b { color: #7fb2ff; }
      .g-exp { height: 6px; background: rgba(255,255,255,.08); }
      .g-exp i { display: block; height: 100%; background: linear-gradient(90deg, #3b82f6, #7c5cff); }
      .g-stats { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 8px; padding: 12px 14px 4px; }
      .g-stat { background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.07); border-radius: 10px; padding: 8px 10px; min-width: 0; }
      .g-stat span { display: block; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #8f9ab7; font-weight: 800; }
      .g-stat b { display: block; font-size: 16px; font-weight: 900; color: #f4f7ff; line-height: 1.2; margin-top: 3px; }
      .g-stat small { display: block; font-size: 10px; color: #7a879e; margin-top: 1px; }
      .g-sec { padding: 12px 14px 0; font-size: 11px; font-weight: 900; text-transform: uppercase; letter-spacing: .05em; color: #8f9ab7; }
      .g-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 14px 0; }
      .g-chip { font-size: 12px; font-weight: 800; color: #dbe6ff; background: rgba(59,130,246,.14); border: 1px solid rgba(59,130,246,.28); border-radius: 999px; padding: 4px 9px; }
      .g-perks { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 6px; padding: 8px 14px 0; }
      .g-perk { display: flex; align-items: center; gap: 8px; background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.06); border-radius: 9px; padding: 6px 9px; min-width: 0; }
      .g-perk-ic { font-size: 15px; flex: none; }
      .g-perk-tx { min-width: 0; }
      .g-perk-tx b { display: block; font-size: 12px; color: #eef2fb; font-weight: 800; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .g-lvl { font-size: 10px; font-weight: 800; color: #7fb2ff; background: rgba(59,130,246,.16); border-radius: 5px; padding: 0 5px; margin-left: 2px; }
      .g-perk-tx small { display: block; font-size: 10.5px; color: #8f9ab7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .g-members { display: flex; flex-direction: column; gap: 4px; padding: 8px 14px 0; max-height: 300px; overflow: auto; }
      .g-member { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 8px; }
      .g-member:nth-child(odd) { background: rgba(255,255,255,.025); }
      .g-role { font-size: 13px; flex: none; width: 18px; text-align: center; }
      .g-member-tx { min-width: 0; flex: 1; }
      .g-member-tx b { display: block; font-size: 12px; color: #eef2fb; font-weight: 800; }
      .g-member-tx small { display: block; font-size: 10px; color: #7a879e; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .g-coins { font-size: 12px; font-weight: 900; color: #f2c14e; flex: none; }
      .g-desc { padding: 8px 14px 0; font-size: 12.5px; color: #cdd6ea; white-space: pre-wrap; line-height: 1.5; }
      .guild-card .action-row { padding: 12px 14px 14px; }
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
      /* ===== Вкладка «Инвентарь» ===== */
      .inv-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin: 12px 0; }
      .inv-chips { display: flex; flex-wrap: wrap; gap: 6px; flex: 1 1 auto; }
      .inv-chip {
        width: auto; margin: 0; padding: 5px 11px; border-radius: 999px; cursor: pointer; font-size: 12px; font-weight: 700;
        color: #cdd6e6; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.10);
      }
      .inv-chip b { color: #9da8ba; font-weight: 700; margin-left: 2px; }
      .inv-chip.active { color: #fff; background: rgba(59,130,246,.22); border-color: rgba(59,130,246,.55); }
      .inv-chip.active b { color: #bfdbfe; }
      .inv-sort { display: flex; align-items: center; gap: 6px; color: #9da8ba; font-size: 12px; flex: 0 0 auto; }
      .inv-sort select {
        padding: 5px 8px; border-radius: 9px; background: rgba(255,255,255,.06); color: #f7f9ff;
        border: 1px solid rgba(255,255,255,.12); font: inherit; font-size: 12px; cursor: pointer;
      }
      .inv-toggle { display: flex; align-items: center; gap: 6px; color: #cdd6e6; font-size: 12px; cursor: pointer; flex: 0 0 auto; white-space: nowrap; }
      .inv-toggles { display: flex; flex-wrap: wrap; gap: 8px 14px; flex: 0 0 auto; }
      .inv-craft-line { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .inv-craft-detail { display: block; color: #9aa7bd; font-size: 11.5px; margin-top: 3px; }
      .inv-toggle input { width: auto; margin: 0; cursor: pointer; accent-color: #3b82f6; }
      .inv-toggle b { color: #93c5fd; font-weight: 800; }
      .inv-hint { margin: 12px 0; padding: 9px 12px; border-radius: 11px; color: #9da8ba; font-size: 12px; background: rgba(255,255,255,.03); border: 1px dashed rgba(255,255,255,.12); }
      .inv-methods { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 10px; margin-top: 12px; }
      .inv-up {
        width: 100%; margin: 0; padding: 10px 8px; border-radius: 12px; cursor: pointer; font-weight: 800; font-size: 13px;
        display: flex; flex-direction: column; align-items: center; gap: 3px; text-align: center;
        color: #dbe4f5; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.12);
      }
      .inv-up.primary { color: #fff; background: #3b82f6; border-color: #3b82f6; }
      .inv-up.primary:hover:not(:disabled) { background: #2f6fe0; }
      .inv-up:hover:not(:disabled) { border-color: rgba(59,130,246,.5); }
      .inv-up small { font-weight: 600; font-size: 10.5px; opacity: .8; }
      /* ===== Под-вкладки «Карты» (Обзор/Одинаковые/Эксклюзивный/Рандомный) ===== */
      /* .inv-cards-tabs/.inv-cards-tab унифицированы вместе с .sub-tabs выше (единый сегмент-контрол). */
      .inv-toolbar.mono { margin-bottom: 4px; }
      .inv-method-info { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; color: #9da8ba; font-size: 12.5px; line-height: 1.45; }
      .inv-info { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: rgba(59,130,246,.22); color: #bfdbfe; font-size: 11px; font-weight: 900; font-style: italic; cursor: help; position: relative; margin-left: 6px; flex: 0 0 auto; }
      .inv-info::after {
        content: attr(data-tip); position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
        width: max-content; max-width: 250px; background: #0e0f13; border: 1px solid rgba(255,255,255,.16); border-radius: 9px;
        padding: 8px 10px; font-size: 11.5px; font-weight: 600; font-style: normal; color: #e6ebf5; line-height: 1.4;
        box-shadow: 0 12px 30px rgba(0,0,0,.55); opacity: 0; pointer-events: none; transition: opacity .12s; z-index: 6; text-align: left; white-space: normal;
      }
      .inv-info:hover::after, .inv-info:focus::after { opacity: 1; }
      .inv-same-wrap { display: flex; flex-direction: column; gap: 16px; margin-top: 10px; }
      .inv-rank-sec { display: flex; flex-direction: column; gap: 8px; }
      .inv-rank-sec-head { font-size: 11.5px; font-weight: 900; text-transform: uppercase; letter-spacing: .04em; color: #8f9ab7; }
      .inv-same-group, .inv-method-block { display: flex; flex-direction: column; gap: 4px; padding: 9px 12px; border-radius: 12px; background: rgba(255,255,255,.03); border: 1px solid rgba(255,255,255,.06); }
      .inv-same-title { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 3px; }
      .inv-same-name { color: #f7f9ff; font-size: 13px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .inv-same-title span:last-child { color: #9da8ba; font-size: 11px; font-weight: 600; flex: 0 0 auto; }
      .inv-pair { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 0; }
      .inv-pair.leftover { opacity: .6; }
      .inv-pair-flow { display: flex; align-items: center; gap: 11px; min-width: 0; flex-wrap: wrap; }
      .inv-pair-card { width: 66px; height: 90px; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.06); flex: 0 0 auto; display: flex; align-items: center; justify-content: center; }
      .inv-pair-card img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .inv-pair-card .inv-noimg { color: #9da8ba; font-size: 26px; }
      .inv-pair-op { color: #7f8ca2; font-size: 22px; font-weight: 800; flex: 0 0 auto; }
      .inv-pair-result { position: relative; width: 66px; height: 90px; border-radius: 10px; border: 2px dashed rgba(59,130,246,.55); background: rgba(59,130,246,.09); display: flex; align-items: center; justify-content: center; flex: 0 0 auto; }
      .inv-pair-q { color: #7fb2ff; font-size: 34px; font-weight: 900; line-height: 1; }
      .inv-pair-result .inv-card-rank { position: absolute; inset: auto 4px 4px auto; top: auto; left: auto; padding: 1px 7px; font-size: 12px; }
      .inv-pair-need { color: #9da8ba; font-size: 11.5px; }
      .inv-pair > .primary { width: auto; margin: 0; padding: 8px 16px; flex: 0 0 auto; }
      /* Модалка подтверждения прокачки (в расширении) */
      .inv-confirm-modal { max-width: 440px; width: calc(100% - 40px); background: #16171c; border: 1px solid rgba(255,255,255,.12); border-radius: 16px; box-shadow: 0 26px 64px rgba(0,0,0,.6); overflow: hidden; }
      .inv-confirm-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,.08); }
      .inv-confirm-head b { color: #f7f9ff; font-size: 15px; font-weight: 900; }
      .inv-confirm-body { padding: 18px 16px; display: flex; flex-direction: column; gap: 12px; }
      .inv-confirm-flow { display: flex; align-items: center; justify-content: center; gap: 11px; flex-wrap: wrap; }
      .inv-confirm-lead { text-align: center; color: #e6ebf5; font-size: 14px; font-weight: 700; margin: 0; }
      .inv-confirm-lead b { color: #7fb2ff; }
      .inv-confirm-note { text-align: center; color: #9da8ba; font-size: 12.5px; line-height: 1.5; margin: 0; }
      .inv-confirm-note b { color: #f7f9ff; }
      .inv-confirm-actions { display: flex; gap: 10px; justify-content: flex-end; padding: 14px 16px; border-top: 1px solid rgba(255,255,255,.08); }
      .inv-confirm-actions button { width: auto; margin: 0; padding: 9px 20px; border-radius: 10px; font-weight: 800; font-size: 13px; cursor: pointer; }
      .inv-confirm-actions button:not(.primary) { color: #dbe4f5; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); }
      .inv-confirm-actions button:not(.primary):hover { background: rgba(255,255,255,.1); }
      /* Компактная модалка карты (как на сайте, со ссылками) — клик по плитке И результат прокачки */
      .cardx-modal { position: relative; max-width: 340px; width: calc(100% - 40px); max-height: calc(100vh - 56px); overflow-y: auto; background: #16171c; border: 1px solid rgba(255,255,255,.12); border-radius: 18px; box-shadow: 0 26px 70px rgba(0,0,0,.62); padding: 16px 16px 14px; display: flex; flex-direction: column; align-items: center; gap: 9px; }
      .cardx-close { position: absolute; top: 10px; right: 10px; z-index: 2; }
      .cardx-won { align-self: stretch; text-align: center; font-size: 13px; font-weight: 800; color: #86efac; background: rgba(34,197,94,.14); border: 1px solid rgba(34,197,94,.35); border-radius: 10px; padding: 6px 10px; }
      .cardx-cover { position: relative; width: 210px; max-width: 78%; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.05); box-shadow: 0 10px 30px rgba(0,0,0,.5); }
      .cardx-cover img, .cardx-cover video { width: 100%; height: auto; display: block; }
      .cardx-cover > span:not(.inv-card-rank):not(.cardx-stars):not(.cardx-anim) { display: flex; align-items: center; justify-content: center; min-height: 260px; color: #9da8ba; font-size: 40px; }
      .cardx-cover .inv-card-rank { top: 8px; left: 8px; font-size: 13px; padding: 2px 9px; }
      .cardx-stars { position: absolute; top: 8px; right: 8px; padding: 2px 8px; border-radius: 8px; font-size: 12px; font-weight: 800; color: #fde68a; background: rgba(0,0,0,.6); }
      .cardx-anim { position: absolute; bottom: 8px; right: 8px; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 11px; color: #fff; background: rgba(34,197,94,.85); }
      .cardx-name { font-size: 19px; font-weight: 900; color: #f7f9ff; text-align: center; line-height: 1.15; }
      .cardx-fav { color: #fbbf24; }
      .cardx-link { display: inline-flex; align-items: center; gap: 4px; font-size: 14px; font-weight: 800; color: #7fb2ff; text-decoration: none; text-align: center; }
      .cardx-link:hover { color: #a9cbff; text-decoration: underline; }
      .cardx-link i { font-style: normal; font-size: 12px; }
      .cardx-title-plain { font-size: 13px; color: #9da8ba; text-align: center; }
      .cardx-chips { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 2px; }
      .cardx-chip { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 700; color: #dbe4f5; background: rgba(59,130,246,.14); border: 1px solid rgba(59,130,246,.3); border-radius: 999px; padding: 6px 13px; }
      .cardx-chip b { color: #fff; font-weight: 900; }
      .cardx-actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
      .cardx-btn { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; font-weight: 700; color: #cfe0ff; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); border-radius: 999px; padding: 7px 14px; text-decoration: none; cursor: pointer; }
      .cardx-btn:hover:not(.plain) { background: rgba(255,255,255,.11); }
      .cardx-btn.plain { cursor: default; }
      .cardx-meta { display: flex; flex-wrap: wrap; gap: 6px 16px; justify-content: center; font-size: 12px; color: #9da8ba; margin-top: 2px; }
      .cardx-meta b { color: #f7f9ff; font-weight: 800; }
      .cardx-desc { font-size: 12px; color: #9da8ba; line-height: 1.5; text-align: center; }
      .cardx-foot { font-size: 10.5px; color: #6c7691; text-align: center; margin-top: 2px; }
      .cardx-chip.clickable { cursor: pointer; transition: filter .12s, background .12s; }
      .cardx-chip.clickable:hover { background: rgba(59,130,246,.26); filter: brightness(1.08); }
      /* Под-вид списка (желающие / источники) */
      .cardx-list-head { align-self: stretch; display: flex; align-items: center; gap: 10px; padding-bottom: 4px; border-bottom: 1px solid rgba(255,255,255,.08); }
      .cardx-list-head b { color: #f7f9ff; font-size: 15px; font-weight: 900; }
      .cardx-back { width: auto; margin: 0; padding: 6px 12px; border-radius: 9px; font-size: 12px; font-weight: 800; color: #cfe0ff; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); cursor: pointer; }
      .cardx-back:hover { background: rgba(255,255,255,.11); }
      .cardx-list-body { align-self: stretch; max-height: min(420px, 60vh); overflow-y: auto; margin-top: 4px; }
      .cardx-list-empty { text-align: center; color: #9da8ba; font-size: 13px; padding: 26px 8px; }
      .cardx-list-empty.err { color: #ff9aa6; }
      .cardx-users { display: flex; flex-direction: column; gap: 6px; }
      .cardx-user { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 11px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.06); text-decoration: none; color: inherit; transition: border-color .12s, transform .1s; }
      .cardx-user:hover { border-color: rgba(127,178,255,.45); transform: translateY(-1px); }
      .cardx-user img { width: 38px; height: 38px; border-radius: 50%; object-fit: cover; flex: 0 0 auto; background: rgba(255,255,255,.08); }
      .cardx-user-tx { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .cardx-user-tx b { color: #eef2fb; font-size: 13px; font-weight: 800; display: flex; align-items: center; gap: 6px; }
      .cardx-user-tx small { color: #9da8ba; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .cardx-prem { font-style: normal; font-size: 9.5px; font-weight: 900; color: #fde68a; background: rgba(234,179,8,.16); border: 1px solid rgba(234,179,8,.4); border-radius: 5px; padding: 0 5px; }
      .cardx-go { font-style: normal; color: #7fb2ff; font-size: 13px; flex: 0 0 auto; }
      .cardx-srcs { display: flex; flex-direction: column; gap: 6px; }
      .cardx-src { display: flex; flex-direction: column; gap: 1px; padding: 9px 12px; border-radius: 11px; background: rgba(59,130,246,.08); border: 1px solid rgba(59,130,246,.22); }
      .cardx-src b { color: #eaf0fb; font-size: 13px; font-weight: 800; }
      .cardx-src small { color: #9da8ba; font-size: 11px; }
      .inv-card-grid { display: grid; grid-template-columns: repeat(4, minmax(0,1fr)); gap: 10px; margin-top: 12px; }
      .inv-card { display: flex; flex-direction: column; gap: 3px; min-width: 0; cursor: pointer; }
      .inv-card:hover .inv-card-cover { box-shadow: 0 0 0 2px rgba(59,130,246,.7); transform: translateY(-2px); }
      .inv-card .inv-card-cover { transition: transform .12s, box-shadow .12s; }
      .inv-card-cover { position: relative; width: 100%; aspect-ratio: 3/4; border-radius: 10px; overflow: hidden; background: rgba(255,255,255,.05); }
      .inv-card.dup .inv-card-cover { box-shadow: 0 0 0 2px rgba(59,130,246,.55); }
      .inv-card-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .inv-card-cover .drop-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: #9da8ba; }
      .inv-card b { color: #f7f9ff; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .inv-card > span { color: #9da8ba; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .inv-card-rank {
        position: absolute; top: 4px; left: 4px; padding: 1px 6px; border-radius: 6px; font-size: 11px; font-weight: 800;
        color: #fff; background: rgba(0,0,0,.55); backdrop-filter: blur(2px);
      }
      .inv-card-rank.r-s, .inv-card-rank.r-a { background: rgba(234,179,8,.9); }
      .inv-card-rank.r-b { background: rgba(168,85,247,.85); }
      .inv-card-rank.r-c { background: rgba(59,130,246,.85); }
      .inv-card-rank.r-re, .inv-card-rank.r-ev { background: rgba(236,72,153,.9); }
      .inv-card-badges { position: absolute; top: 4px; right: 4px; display: flex; flex-direction: column; gap: 3px; align-items: flex-end; }
      .inv-b { padding: 1px 6px; border-radius: 6px; font-size: 10.5px; font-weight: 800; color: #fff; background: rgba(0,0,0,.6); }
      .inv-b.count { background: rgba(59,130,246,.9); }
      .inv-b.fav { background: rgba(234,179,8,.9); }
      .inv-b.awk { background: rgba(139,92,246,.9); }
      .inv-b.anim { background: rgba(34,197,94,.85); }
      .theme-card .theme-on { position: absolute; top: 6px; right: 6px; padding: 1px 7px; border-radius: 6px; font-size: 10.5px; font-weight: 800; color: #fff; background: rgba(59,130,246,.9); }
      /* ===== Вкладка «Карты» (фарм + галерея дропов) ===== */
      .cards-stat-row { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 10px; margin-bottom: 12px; }
      .cards-run { margin: 10px 0 2px; padding: 8px 11px; border-radius: 10px; font-size: 12px; color: #cfe0ff; background: rgba(59,130,246,.12); border: 1px solid rgba(59,130,246,.32); }
      .cards-run b { color: #fff; }
      .cards-hint { margin-top: 10px; font-size: 11.5px; color: #9da8ba; }
      .link-inline { width: auto; margin: 0; padding: 0; background: none; border: none; color: #6aa8ff; font: inherit; font-size: 11.5px; text-decoration: underline; cursor: pointer; }
      .card-drops .inv-card { cursor: default; }
      .card-drops .inv-card:hover .inv-card-cover { transform: none; box-shadow: 0 0 0 1px rgba(255,255,255,.14); }
      .card-drop-time { position: absolute; bottom: 4px; left: 4px; padding: 1px 6px; border-radius: 6px; font-size: 10px; font-weight: 700; color: #eaf0fb; background: rgba(0,0,0,.62); }
      /* ===== Превью карты (модалка) ===== */
      .cardm-modal { max-width: 620px; width: calc(100% - 32px); }
      .cardm-body { display: flex; gap: 16px; align-items: flex-start; }
      .cardm-cover { position: relative; flex: 0 0 200px; width: 200px; aspect-ratio: 3/4; border-radius: 14px; overflow: hidden; background: rgba(255,255,255,.05); box-shadow: 0 8px 26px rgba(0,0,0,.4); }
      .cardm-cover img, .cardm-cover video { width: 100%; height: 100%; object-fit: cover; display: block; }
      .cardm-cover > span:not(.inv-card-rank) { display: flex; align-items: center; justify-content: center; height: 100%; color: #9da8ba; font-size: 40px; }
      .cardm-cover .inv-card-rank { top: 8px; left: 8px; font-size: 13px; padding: 2px 9px; }
      .cardm-info { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
      .cardm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
      .cardm-chip { padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; color: #cdd6e6; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); }
      .cardm-chip.star { color: #fde68a; background: rgba(234,179,8,.14); border-color: rgba(234,179,8,.4); }
      .cardm-chip.anim { color: #86efac; background: rgba(34,197,94,.14); border-color: rgba(34,197,94,.4); }
      .cardm-chip.fav { color: #fca5a5; background: rgba(234,179,8,.12); border-color: rgba(234,179,8,.4); }
      .cardm-meta { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 8px 14px; }
      .cardm-stat { display: flex; flex-direction: column; gap: 1px; }
      .cardm-stat span { color: #9da8ba; font-size: 11px; }
      .cardm-stat b { color: #f7f9ff; font-size: 14px; }
      .cardm-battle { padding: 10px; border-radius: 12px; background: rgba(139,92,246,.10); border: 1px solid rgba(139,92,246,.28); display: flex; flex-direction: column; gap: 8px; }
      .cardm-battle-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .cardm-battle-row .cardm-stat { align-items: center; text-align: center; }
      .cardm-skill { border-top: 1px solid rgba(255,255,255,.08); padding-top: 8px; }
      .cardm-skill-head { display: flex; justify-content: space-between; gap: 8px; }
      .cardm-skill-head b { color: #ddd6fe; font-size: 13px; }
      .cardm-skill-head span { color: #fde68a; font-size: 12px; flex: 0 0 auto; }
      .cardm-skill p { margin: 4px 0 0; color: #c8d0de; font-size: 12px; line-height: 1.45; }
      .cardm-desc span { color: #9da8ba; font-size: 11px; }
      .cardm-desc p { margin: 3px 0 0; color: #dbe4f5; font-size: 12.5px; line-height: 1.5; font-style: italic; }
      @media (max-width: 560px) {
        .cardm-body { flex-direction: column; align-items: center; }
        .cardm-cover { flex-basis: auto; width: 60%; max-width: 220px; }
        .cardm-info { width: 100%; }
      }
      @media (max-width: 560px) {
        .inv-card-grid { grid-template-columns: repeat(3, minmax(0,1fr)); }
        .inv-methods { grid-template-columns: 1fr; }
      }
      .norma-lock {
        margin: 0 0 12px; padding: 10px 12px; border-radius: 12px; font-size: 13px; color: #f3f6ff;
        background: rgba(59,130,246,.12); border: 1px solid rgba(59,130,246,.35);
      }
      .norma-lock .link { width: auto; margin: 0; padding: 0; background: none; border: none; color: #3b82f6; text-decoration: underline; cursor: pointer; font-size: 13px; }
      .norma-server-card { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; }
      .norma-server-card.is-done { border-color: rgba(42,203,125,.42); background: linear-gradient(135deg, rgba(22,101,52,.18), rgba(15,23,42,.66)); }
      .norma-server-copy { min-width: 0; display: grid; gap: 3px; }
      .norma-server-copy strong { font-size: 13px; color: var(--text); }
      .norma-server-card.is-done .norma-server-copy strong { color: #62e6a1; }
      .norma-server-copy span { color: var(--muted); font-size: 11px; line-height: 1.35; }
      .norma-server-card button { flex: 0 0 auto; width: auto; margin: 0; padding: 8px 12px; }
      .norma-badge { align-self: center; padding: 3px 10px; border-radius: 999px; font-size: 12px; font-weight: 800; color: #93c5fd; background: rgba(59,130,246,.15); border: 1px solid rgba(59,130,246,.35); }
      .norma-badge.done { color: #86efac; background: rgba(34,197,94,.15); border-color: rgba(34,197,94,.4); }
      .norma-badge.warn { color: #fde68a; background: rgba(245,158,11,.14); border-color: rgba(245,158,11,.42); }
      .norma-mult { margin: 0 0 12px; padding: 8px 11px; border-radius: 11px; font-size: 12px; line-height: 1.4; color: #dbe4f5; background: rgba(250,204,21,.10); border: 1px solid rgba(250,204,21,.30); }
      .norma-mult b { color: #fde68a; }
      button.ghost { width: auto; margin: 10px 0 0; padding: 7px 12px; border-radius: 10px; cursor: pointer; color: #cdd6e6; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); }
      button:disabled { opacity: .45; cursor: not-allowed; }
      /* Встроенный battlepass: его панель рассчитана на фикс-высоту с внутренним скроллом
         (.smbp-body[data-page] { overflow:hidden; display:flex }), из-за чего внутри helper низ
         обрезался и не скроллился. Заставляем контент флоутиться — скроллит общий .main-scroll. */
      .bp-host.smbp-body { display: block !important; overflow: visible !important; height: auto !important; min-height: 0 !important; padding: 4px 0 0 !important; }
      .bp-host .smbp-list { flex: 0 0 auto !important; max-height: none !important; overflow: visible !important; min-height: 0 !important; }
      .bp-host .smbp-overview-dashboard { grid-template-rows: auto auto !important; }
      /* display:block отключает gap исходного battlepass-макета. Возвращаем
         явные интервалы, чтобы карточки не прилипали к панели кнопок. */
      .bp-host.smbp-body[data-page="tasks"] > .smbp-overview,
      .bp-host.smbp-body[data-page="rewards"] > .smbp-overview,
      .bp-host.smbp-body[data-page="tasks"] > .smbp-buttons,
      .bp-host.smbp-body[data-page="rewards"] > .smbp-buttons,
      .bp-host.smbp-body[data-page="tasks"] > .smbp-daily-exp {
        margin-bottom: 12px !important;
      }
      .bp-host.smbp-body[data-page="tasks"] > .smbp-buttons,
      .bp-host.smbp-body[data-page="rewards"] > .smbp-buttons {
        position: relative;
        z-index: 2;
      }
      .bp-host.smbp-body[data-page="rewards"] .smbp-section {
        position: relative;
        display: flex;
        width: 100%;
        min-height: 58px;
        margin: 2px 0 5px !important;
        padding: 10px 14px 10px 17px !important;
        flex-direction: column;
        justify-content: center;
        border: 1px solid rgba(255,255,255,.09);
        border-radius: 13px;
        overflow: hidden;
        box-shadow: inset 0 1px rgba(255,255,255,.025);
      }
      .bp-host.smbp-body[data-page="rewards"] .smbp-section::before {
        content: "";
        position: absolute;
        inset: 10px auto 10px 0;
        width: 3px;
        border-radius: 0 999px 999px 0;
        background: #3b82f6;
        box-shadow: 0 0 10px rgba(59,130,246,.38);
      }
      .bp-host.smbp-body[data-page="rewards"] .smbp-section strong {
        font-size: 13px;
        line-height: 1.2;
      }
      .bp-host.smbp-body[data-page="rewards"] .smbp-section span {
        margin-top: 4px;
        font-size: 11px;
        line-height: 1.25;
      }
      @media (max-width: 700px) {
        .bp-host.smbp-body[data-page="tasks"] > .smbp-overview,
        .bp-host.smbp-body[data-page="rewards"] > .smbp-overview,
        .bp-host.smbp-body[data-page="tasks"] > .smbp-buttons,
        .bp-host.smbp-body[data-page="rewards"] > .smbp-buttons,
        .bp-host.smbp-body[data-page="tasks"] > .smbp-daily-exp {
          margin-bottom: 9px !important;
        }
        .bp-host.smbp-body[data-page="rewards"] .smbp-section {
          min-height: 54px;
          padding: 9px 12px 9px 15px !important;
        }
      }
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
      .bp-host.smbp-body[data-page="rewards"] .smbp-item { padding: 17px 18px !important; min-height: 116px; }
      .bp-host .smbp-reward-line { gap: 12px; margin-top: 8px; }
      .bp-host .smbp-reward-img { width: 54px; height: 54px; border-radius: 10px; object-fit: contain; background: rgba(255,255,255,.05); flex: 0 0 auto; padding: 4px; }
      .bp-host .smbp-reward-line small { font-size: 13px; line-height: 1.4; }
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
        position: relative;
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
      .settings-tabs { display: inline-flex; gap: 3px; margin: 0 0 12px; padding: 3px; border: 1px solid var(--ui-line, rgba(255,255,255,.08)); border-radius: 10px; background: var(--ui-sidebar, rgba(255,255,255,.035)); }
      .settings-sub { flex: 0 0 auto; margin: 0; padding: 7px 12px; color: var(--ui-muted, #b8c3d7); background: transparent; border-color: transparent; box-shadow: none; }
      .settings-sub.active { color: var(--ui-text, #fff); background: color-mix(in srgb,var(--ui-accent) 14%,transparent); border-color: color-mix(in srgb,var(--ui-accent) 25%,transparent); box-shadow: none; }
      .helper-theme-card { overflow: hidden; }
      .helper-theme-card .theme-subtabs { max-width: 440px; margin: 12px 0 14px; }
      .theme-preview { display: flex; align-items: center; gap: 14px; margin: 14px 0; padding: 18px; border-radius: 14px; }
      .theme-preview.nebula { color: #eaf5ff; border: 1px solid rgba(103,232,249,.28); background: radial-gradient(circle at 15% 20%, rgba(34,211,238,.34), transparent 36%), radial-gradient(circle at 85% 90%, rgba(217,70,239,.28), transparent 42%), linear-gradient(135deg,#10172e,#21113c); }
      .theme-preview.sakura { color:#fff1f7; border:1px solid rgba(251,113,133,.32); background:radial-gradient(circle at 14% 20%,rgba(251,113,133,.38),transparent 35%),radial-gradient(circle at 84% 86%,rgba(168,85,247,.3),transparent 42%),linear-gradient(135deg,#32162d,#24113f); }
      .theme-preview.solar { color:#fff7df; border:1px solid rgba(251,191,36,.34); background:radial-gradient(circle at 14% 20%,rgba(251,191,36,.38),transparent 35%),radial-gradient(circle at 84% 86%,rgba(239,68,68,.28),transparent 42%),linear-gradient(135deg,#382416,#341421); }
      .theme-preview.classic { color:#e2e8f0; border:1px solid rgba(148,163,184,.22); background:linear-gradient(135deg,#18202f,#17181d); }
      .theme-preview > span { display:grid; place-items:center; width:44px; height:44px; border-radius:14px; color:#fff; font-size:24px; background:linear-gradient(135deg,#22d3ee,#a855f7); box-shadow:0 0 22px rgba(103,232,249,.42); }
      .theme-preview b, .theme-preview small { display:block; } .theme-preview small { margin-top:3px; color:#cbd5f5; }
      .theme-actions { display:flex; flex-wrap:wrap; gap:9px; }
      .theme-choice { width:auto; margin:0; color:#cbd5e1; background:rgba(255,255,255,.04); }
      .theme-choice.active { color:#fff; border-color:rgba(103,232,249,.6); background:linear-gradient(135deg,rgba(34,211,238,.24),rgba(168,85,247,.22)); box-shadow:0 0 16px rgba(34,211,238,.12); }
      .theme-note p { margin:7px 0 0; }
      /* ===== SailorM UI v2: stable grouped navigation, scalable cards and four complete themes ===== */
      .launcher {
        right: 22px; bottom: 22px; width: 58px; height: 58px; padding: 10px;
        justify-content: center; border-radius: 19px; touch-action: none; user-select: none;
        background: linear-gradient(145deg, rgba(18,28,50,.97), rgba(28,16,50,.97));
        border: 1px solid rgba(129,140,248,.52);
        box-shadow: 0 18px 52px rgba(0,0,0,.48), 0 0 22px rgba(99,102,241,.22);
        transition: transform .16s ease, box-shadow .16s ease, border-color .16s ease;
      }
      .launcher:hover { transform: translateY(-2px); border-color: rgba(165,180,252,.85); box-shadow: 0 22px 58px rgba(0,0,0,.52), 0 0 28px rgba(99,102,241,.34); }
      .launcher:active { transform: scale(.96); }
      .launcher .sm-logo { width: 38px; height: 38px; pointer-events: none; }
      .shell {
        --ui-bg:#111522; --ui-surface:#171c2b; --ui-surface-2:#1d2335; --ui-sidebar:#0d111c;
        --ui-text:#f4f7ff; --ui-muted:#aeb8cc; --ui-line:rgba(148,163,184,.18);
        --ui-accent:#818cf8; --ui-accent-2:#c084fc; --ui-soft:rgba(129,140,248,.14);
        --sidebar-w: 250px;
        width:min(1480px,calc(100vw - 32px)); height:min(1040px,calc(100vh - 32px));
        grid-template-columns:var(--sidebar-w) minmax(0,1fr); border-radius:24px; font-size:clamp(14px,.63vw,16px); line-height:1.5;
        color:var(--ui-text); background:var(--ui-bg); border-color:var(--ui-line);
        box-shadow:0 34px 110px rgba(0,0,0,.56),0 0 0 1px rgba(255,255,255,.025);
      }
      .sidebar { padding:14px 12px; background:var(--ui-sidebar)!important; border-color:var(--ui-line)!important; }
      .brand { grid-template-columns:44px 1fr 26px 26px; padding:2px 4px 15px; border-color:var(--ui-line); gap:10px 8px; }
      .brand b { font-size:15px; letter-spacing:-.01em; }
      .brand > div > span { font-size:11px; letter-spacing:.08em; text-transform:uppercase; }
      .side-group { margin-top:13px; }
      .side-label { margin:0 0 7px 8px; font-size:10px; letter-spacing:.13em; }
      .sub-status { margin:0 4px 10px; min-height:36px; border-radius:12px; }
      .side-tab { min-height:44px; margin-bottom:4px; padding:7px 10px; border-radius:10px; }
      .side-tab .nav-icon { width:36px; height:36px; flex:0 0 36px; border-radius:11px; background:rgba(255,255,255,.05); border:1px solid rgba(255,255,255,.08); transition:background .15s ease, border-color .15s ease, box-shadow .15s ease; }
      .side-tab:hover .nav-icon { background:rgba(255,255,255,.09); border-color:rgba(255,255,255,.16); }
      .side-tab b { font-size:14px; font-weight:650; line-height:1.3; }
      .side-tab.active { background:color-mix(in srgb,var(--ui-accent) 12%,transparent)!important; border-color:color-mix(in srgb,var(--ui-accent) 30%,transparent)!important; box-shadow:none!important; }
      .side-tab.active .nav-icon { color:var(--ui-text); background:color-mix(in srgb,var(--ui-accent) 14%,transparent); border-color:color-mix(in srgb,var(--ui-accent) 55%,transparent); box-shadow:0 0 12px var(--ui-soft); }
      .primary { color:#fff!important; background:linear-gradient(135deg,var(--ui-accent),var(--ui-accent-2))!important; border-color:transparent!important; }
      .side-tab.active::before { display:none!important; }
      .workspace-head { min-height:76px; padding:14px 24px; background:color-mix(in srgb,var(--ui-surface) 92%,transparent)!important; border-color:var(--ui-line)!important; }
      .workspace-head h2 { font-size:clamp(21px,1vw,26px); letter-spacing:-.02em; }
      .workspace-head p { font-size:clamp(12px,.54vw,14px); color:var(--ui-muted); }
      .main-scroll { padding:18px 24px 28px; }
      .section-tabs {
        position:sticky; top:-18px; z-index:25; display:flex; align-items:center; gap:6px;
        margin:-18px -24px 18px; padding:12px 24px;
        background:color-mix(in srgb,var(--ui-bg) 88%,transparent); border-bottom:1px solid var(--ui-line);
        backdrop-filter:blur(18px) saturate(130%);
      }
      .section-tab { width:auto; min-height:34px; margin:0; padding:7px 12px; border-radius:8px; color:var(--ui-muted); background:transparent; border-color:transparent; }
      .section-tab:hover { color:var(--ui-text); background:color-mix(in srgb,var(--ui-accent) 5%,transparent); }
      .section-tab.active { color:var(--ui-text); background:color-mix(in srgb,var(--ui-accent) 14%,transparent); border-color:color-mix(in srgb,var(--ui-accent) 25%,transparent); box-shadow:none; }
      button,input,textarea,select { border-radius:12px; border-color:var(--ui-line); color:var(--ui-text); background:color-mix(in srgb,var(--ui-surface-2) 88%,transparent); }
      button { min-height:40px; padding:9px 14px; font-weight:750; box-shadow:inset 0 1px rgba(255,255,255,.035); }
      button:hover { transform:translateY(-1px); color:var(--ui-text); border-color:color-mix(in srgb,var(--ui-accent) 58%,transparent); background:color-mix(in srgb,var(--ui-accent) 12%,var(--ui-surface-2)); }
      .side-tab,.side-subtab,.sub-tab,.inv-cards-tab,.settings-sub,.section-tab { box-shadow:none; }
      .side-subtab,.sub-tab,.inv-cards-tab,.settings-sub,.section-tab { min-height:34px; }
      .side-tab { min-height:44px; }
      .side-tab:hover,.side-subtab:hover,.sub-tab:hover,.inv-cards-tab:hover,.settings-sub:hover,.section-tab:hover {
        transform:none; border-color:color-mix(in srgb,var(--ui-accent) 22%,transparent);
        background:color-mix(in srgb,var(--ui-accent) 5%,transparent);
      }
      .side-tab.active:hover { background:color-mix(in srgb,var(--ui-accent) 12%,transparent); border-color:color-mix(in srgb,var(--ui-accent) 30%,transparent); }
      .side-subtab.active:hover,.sub-tab.active:hover,.inv-cards-tab.active:hover,.settings-sub.active:hover,.section-tab.active:hover {
        background:color-mix(in srgb,var(--ui-accent) 14%,transparent); border-color:color-mix(in srgb,var(--ui-accent) 25%,transparent);
      }
      button:active { transform:translateY(0) scale(.985); }
      button:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible { outline:2px solid color-mix(in srgb,var(--ui-accent) 72%,white); outline-offset:2px; }
      button:disabled { transform:none; cursor:not-allowed; opacity:.48; }
      .primary { min-height:42px; box-shadow:0 8px 20px color-mix(in srgb,var(--ui-accent) 22%,transparent)!important; }
      .panel-card,.stat-box,.now,.signal,.drop-card,.pick-card,.pending-summary { color:var(--ui-text); background:var(--ui-surface)!important; border-color:var(--ui-line)!important; }
      .panel-card { padding:18px; border-radius:18px; }
      .stat-box { padding:15px; border-radius:16px; }
      .stat-box b { font-size:24px; color:var(--ui-text); }
      .section-head h3 { font-size:16px; }
      .section-head p,.muted,small,.field span { color:var(--ui-muted); }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]) { width:48px!important; min-width:48px; height:26px!important; min-height:26px; flex-basis:48px; }
      input[type=checkbox]:not([data-murim-dust-card]):not([data-cc-dust-cell]):checked { background-position:calc(100% - 3px) center!important; }
      .settings-tabs,.sub-tabs,.inv-cards-tabs { width:fit-content; max-width:100%; padding:3px; gap:3px; border-radius:10px; background:var(--ui-sidebar); border-color:var(--ui-line); }
      .settings-sub,.sub-tab,.inv-cards-tab { min-height:34px; border-radius:8px; color:var(--ui-muted); box-shadow:none; transform:none; }
      .settings-sub.active,.sub-tab.active,.inv-cards-tab.active { color:var(--ui-text)!important; background:color-mix(in srgb,var(--ui-accent) 14%,transparent)!important; border-color:color-mix(in srgb,var(--ui-accent) 25%,transparent)!important; box-shadow:none!important; }
      /* ===== Navigation refresh: section cards + embedded tab rails ===== */
      .sidebar { padding:15px 12px 14px; }
      .side-group { display:grid; gap:7px; margin-top:14px; }
      .side-label { display:flex; align-items:center; gap:8px; margin:0 8px 2px; color:color-mix(in srgb,var(--ui-muted) 86%,transparent); font-size:10px; font-weight:850; letter-spacing:.14em; }
      .side-label::after { content:''; height:1px; flex:1; background:linear-gradient(90deg,var(--ui-line),transparent); }
      .sub-status { margin:0 3px 3px; padding:8px 10px; border-radius:11px; }
      /* ==== Sidebar nav v3: flat rows, accent-left-bar groups, underline subtabs ==== */
      .side-nav-group { display:block; margin:0; border:0; border-radius:12px; background:transparent; transition:background .18s ease; }
      .side-nav-group > .side-tab { position:relative; min-height:50px; margin:0; padding:7px 9px; border:0!important; border-radius:11px; background:transparent!important; box-shadow:none!important; }
      .side-nav-group > .side-tab::before { content:''; position:absolute; top:10px; bottom:10px; left:-4px; width:3px; border-radius:999px; background:transparent; transition:background .18s ease; }
      .side-nav-group.active > .side-tab::before { background:linear-gradient(180deg,var(--ui-accent),var(--ui-accent-2)); box-shadow:0 0 10px color-mix(in srgb,var(--ui-accent) 45%,transparent); }
      .side-nav-group > .side-tab:hover { background:color-mix(in srgb,var(--ui-accent) 6%,transparent)!important; }
      .side-nav-group.active > .side-tab:hover { background:color-mix(in srgb,var(--ui-accent) 7%,transparent)!important; }
      .side-nav-group.active > .side-tab b { color:var(--ui-text); }
      .side-tab .nav-icon { width:34px; height:34px; flex:0 0 34px; border:0; border-radius:10px; color:var(--ui-muted); background:color-mix(in srgb,var(--ui-surface-2) 64%,transparent); transition:color .18s ease,background .18s ease,box-shadow .18s ease; }
      .side-tab .nav-icon-svg { width:18px; height:18px; }
      .side-nav-group.active .side-tab .nav-icon { color:var(--ui-accent); background:color-mix(in srgb,var(--ui-accent) 15%,transparent); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ui-accent) 30%,transparent); }
      .side-tab:hover .nav-icon { color:var(--ui-text); background:color-mix(in srgb,var(--ui-surface-2) 90%,transparent); }
      .side-nav-group.active .side-tab:hover .nav-icon { color:var(--ui-accent); background:color-mix(in srgb,var(--ui-accent) 17%,transparent); }
      .nav-copy { display:grid; min-width:0; gap:1px; text-align:left; }
      .side-tab b { overflow:hidden; color:var(--ui-text); font-size:13px; font-weight:750; letter-spacing:-.01em; text-overflow:ellipsis; white-space:nowrap; }
      .side-tab .nav-copy small { overflow:hidden; color:color-mix(in srgb,var(--ui-muted) 82%,transparent); font-size:10px; font-weight:600; line-height:1.3; text-overflow:ellipsis; white-space:nowrap; }
      .nav-chevron { display:grid; place-items:center; width:20px; height:20px; margin:0 2px 0 0; border-radius:7px; color:color-mix(in srgb,var(--ui-muted) 80%,transparent); font-size:15px; font-weight:600; opacity:.85; transition:transform .16s ease,color .16s ease,opacity .16s ease; }
      .side-nav-group:hover .nav-chevron { color:var(--ui-text); opacity:1; }
      .side-nav-group.expanded .nav-chevron { color:var(--ui-accent); opacity:1; }
      .side-subnav { display:grid; gap:1px; margin:1px 4px 7px 15px; padding:0 0 4px; border-left:0; }
      .side-subtab { position:relative; display:flex; align-items:center; min-height:32px; width:100%; margin:0; padding:6px 10px 6px 12px; border:0!important; border-radius:8px; color:var(--ui-muted); background:transparent; font-size:12.5px; font-weight:650; letter-spacing:.002em; line-height:1.2; text-align:left; box-shadow:none!important; transform:none!important; transition:color .15s ease,background .15s ease; }
      .side-subtab::before { content:''; position:absolute; left:-8px; top:22%; bottom:22%; width:2px; border-radius:999px; background:transparent; transition:background .16s ease,box-shadow .16s ease; }
      .side-subtab:hover { color:var(--ui-text); background:color-mix(in srgb,var(--ui-accent) 6%,transparent); }
      .side-subtab.active { color:var(--ui-text)!important; background:color-mix(in srgb,var(--ui-accent) 10%,transparent)!important; box-shadow:none!important; font-weight:750; }
      .side-subtab.active::before { background:var(--ui-accent); box-shadow:0 0 8px color-mix(in srgb,var(--ui-accent) 55%,transparent); }
      .sub-tabs,.settings-tabs,.inv-cards-tabs { position:relative; display:flex; align-items:center; width:auto; max-width:100%; gap:4px; margin:0 0 16px; padding:5px; overflow-x:auto; overscroll-behavior-x:contain; border:1px solid var(--ui-line); border-radius:14px; background:linear-gradient(135deg,color-mix(in srgb,var(--ui-surface-2) 88%,transparent),color-mix(in srgb,var(--ui-surface) 88%,transparent)); box-shadow:inset 0 1px rgba(255,255,255,.035); scrollbar-width:thin; }
      .sub-tabs::-webkit-scrollbar,.settings-tabs::-webkit-scrollbar,.inv-cards-tabs::-webkit-scrollbar { height:5px; }
      .sub-tabs::-webkit-scrollbar-thumb,.settings-tabs::-webkit-scrollbar-thumb,.inv-cards-tabs::-webkit-scrollbar-thumb { background:color-mix(in srgb,var(--ui-muted) 36%,transparent); border-radius:999px; }
      .sub-tab,.settings-sub,.inv-cards-tab { position:relative; flex:0 0 auto; min-height:36px; margin:0; padding:8px 12px; border:1px solid transparent!important; border-radius:10px; color:var(--ui-muted); background:transparent!important; font-size:12px; font-weight:750; letter-spacing:.002em; box-shadow:none!important; transform:none!important; }
      .sub-tab:hover,.settings-sub:hover,.inv-cards-tab:hover { color:var(--ui-text); background:color-mix(in srgb,var(--ui-accent) 8%,transparent)!important; }
      .sub-tab.active,.settings-sub.active,.inv-cards-tab.active { color:#fff!important; border-color:transparent!important; background:linear-gradient(125deg,var(--ui-accent),var(--ui-accent-2))!important; box-shadow:0 6px 16px color-mix(in srgb,var(--ui-accent) 24%,transparent)!important; }
      .sub-tab.active::after,.settings-sub.active::after,.inv-cards-tab.active::after { content:''; position:absolute; right:7px; bottom:5px; left:7px; height:2px; border-radius:999px; background:rgba(255,255,255,.74); }
      .theme-light .side-nav-group.active > .side-tab:hover { background:color-mix(in srgb,var(--ui-accent) 8%,#fff)!important; }
      .theme-light .side-tab .nav-icon { background:color-mix(in srgb,#0f172a 7%,transparent); }
      .theme-light .side-nav-group.active .side-tab .nav-icon { background:color-mix(in srgb,var(--ui-accent) 14%,#fff); box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ui-accent) 24%,transparent); }
      .theme-light .side-tab b { color:var(--ui-text)!important; }
      .theme-light .sub-tab.active,.theme-light .settings-sub.active,.theme-light .inv-cards-tab.active { color:#fff!important; }
      .theme-actions { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
      .theme-choice { min-height:54px; display:flex; align-items:center; justify-content:center; gap:9px; font-size:13px; }
      .theme-dot { width:18px; height:18px; border-radius:50%; box-shadow:0 0 0 2px rgba(255,255,255,.13); }
      .theme-dot.light { background:linear-gradient(135deg,#fff,#dbeafe); }
      .theme-dot.black { background:linear-gradient(135deg,#171717,#000); }
      .theme-dot.aurora { background:linear-gradient(135deg,#22d3ee,#a855f7); }
      .theme-dot.midnight { background:linear-gradient(135deg,#312e81,#111827); }
      .theme-preview { min-height:112px; border-radius:18px; }
      .theme-preview.light { color:#15203a; border:1px solid #cbd5e1; background:linear-gradient(135deg,#fff,#eef4ff); }
      .theme-preview.black { color:#f8fafc; border:1px solid #333; background:linear-gradient(135deg,#171717,#030303); }
      .theme-preview.aurora { color:#effcff; border:1px solid rgba(103,232,249,.35); background:radial-gradient(circle at 15% 20%,rgba(34,211,238,.4),transparent 36%),radial-gradient(circle at 85% 90%,rgba(217,70,239,.34),transparent 42%),linear-gradient(135deg,#10172e,#21113c); }
      .theme-preview.midnight { color:#eef2ff; border:1px solid rgba(129,140,248,.3); background:radial-gradient(circle at 80% 10%,rgba(124,58,237,.22),transparent 42%),linear-gradient(135deg,#111827,#1e1b4b); }

      /* Card surfaces are intentionally large enough to read the art at 2560x1440. */
      .inv-card-grid { grid-template-columns:repeat(auto-fill,minmax(170px,1fr)); gap:16px; }
      .inv-card { gap:6px; }
      .inv-card-cover { aspect-ratio:2/3; border-radius:14px; }
      .inv-card b { font-size:13px; }
      .inv-card > span { font-size:12px; }
      /* Upgrade recipes used legacy 66x90 thumbnails. Keep the equation readable
         and let the action move below it only when the content area is narrow. */
      .inv-same-wrap { container:inv-recipes / inline-size; gap:20px; }
      .inv-rank-sec { gap:10px; }
      .inv-rank-sec-head { font-size:13px; letter-spacing:.06em; }
      .inv-same-group,.inv-method-block { gap:12px; padding:15px 16px; border-radius:17px; background:var(--ui-surface)!important; border-color:var(--ui-line)!important; }
      .inv-same-title { min-height:30px; margin:0; }
      .inv-same-name { font-size:16px; color:var(--ui-text); }
      .inv-same-title span:last-child { font-size:12px; color:var(--ui-muted); }
      .inv-pair { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:16px; padding:14px 0 2px; border-top:1px solid var(--ui-line); }
      .inv-same-title + .inv-pair { padding-top:12px; }
      .inv-pair-flow { flex-wrap:nowrap; gap:13px; overflow-x:auto; overflow-y:hidden; padding:2px 3px 7px; scrollbar-width:thin; scrollbar-color:color-mix(in srgb,var(--ui-accent) 55%,transparent) transparent; }
      .inv-pair-card,.inv-pair-result { width:clamp(132px,9vw,168px); height:auto; aspect-ratio:2/3; border-radius:15px; }
      .inv-pair-card[data-inv-card] { cursor:zoom-in; outline:none; transition:transform .16s ease,box-shadow .16s ease,filter .16s ease; }
      .inv-pair-card[data-inv-card]:hover,.inv-pair-card[data-inv-card]:focus-visible { transform:translateY(-3px); filter:brightness(1.06); box-shadow:0 14px 32px color-mix(in srgb,var(--ui-accent) 22%,rgba(0,0,0,.58)); }
      .inv-pair-card[data-inv-card]:focus-visible { box-shadow:0 0 0 3px color-mix(in srgb,var(--ui-accent) 70%,white),0 14px 32px rgba(0,0,0,.45); }
      .inv-pair-op { font-size:28px; }
      .inv-pair-q { font-size:52px; }
      .inv-pair-result .inv-card-rank { right:8px; bottom:8px; padding:3px 9px; font-size:13px; }
      .inv-pair-need { max-width:360px; font-size:13px; line-height:1.45; }
      .inv-pair > .primary { min-width:150px; min-height:46px; padding:10px 18px; align-self:center; }
      .inv-confirm-modal { max-width:760px; background:var(--ui-bg); border-color:var(--ui-line); }
      .inv-confirm-body { padding:22px; gap:16px; }
      .inv-confirm-flow { flex-wrap:nowrap; overflow-x:auto; justify-content:flex-start; padding:4px 2px 10px; }
      @container inv-recipes (max-width:760px) {
        .inv-pair { grid-template-columns:minmax(0,1fr); }
        .inv-pair > .primary { width:100%; }
        .inv-pair-card,.inv-pair-result { width:clamp(106px,25cqw,145px); }
      }
      .card-drop-grid,.pick-grid { grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:16px; }
      .drop-card,.pick-card { min-height:330px; padding:12px; border-radius:16px; }
      .drop-card img,.pick-card img,.drop-empty,.no-image { width:min(100%,210px); height:auto; aspect-ratio:2/3; margin:0 auto 10px; }
      .deck-grid { grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:16px; }
      .deck-card { min-height:390px; grid-template-rows:300px auto; border-radius:18px; }
      .deck-card img,.deck-no-image { width:210px; height:294px; border-radius:14px; }
      .dpool-grid { grid-template-columns:repeat(auto-fill,minmax(125px,1fr)); gap:10px; max-height:560px; }
      .pack-grid { grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:24px 18px; }
      .pack-tile-copy b { font-size:15px; }
      .pack-tile-copy span { font-size:12px; }
      .pack-tile .pack-open-btn { width:92%; min-height:42px; }
      .deck-modal { width:min(1280px,calc(100vw - 36px)); max-height:calc(100vh - 36px); border-radius:24px; background:var(--ui-bg); border-color:var(--ui-line); }
      .deck-modal-body { padding:22px; }
      .cardx-modal { width:min(760px,calc(100vw - 32px)); max-width:760px; max-height:calc(100vh - 32px); padding:22px; gap:12px; border-radius:24px; background:var(--ui-bg); border-color:var(--ui-line); }
      .cardx-cover { width:min(390px,52vw); max-width:none; border-radius:18px; }
      .cardx-name { font-size:24px; }
      .cardx-title-plain,.cardx-link { font-size:15px; }
      .cardx-chip,.cardx-btn { font-size:13px; min-height:38px; }
      .cardx-desc { max-width:620px; font-size:13px; }
      .cardm-modal { max-width:1040px; width:calc(100% - 32px); }
      .cardm-cover { flex:0 0 min(380px,38vw); width:min(380px,38vw); aspect-ratio:2/3; border-radius:18px; }
      .cardm-info { gap:16px; }
      .cardm-stat span { font-size:12px; }.cardm-stat b { font-size:17px; }

      .shell.theme-midnight { --ui-bg:#101421;--ui-surface:#171d2d;--ui-surface-2:#20273a;--ui-sidebar:#0c111d;--ui-text:#f3f6ff;--ui-muted:#aab5ca;--ui-line:rgba(148,163,184,.18);--ui-accent:#818cf8;--ui-accent-2:#a855f7;--ui-soft:rgba(129,140,248,.15); }
      .shell.theme-black { --ui-bg:#080808;--ui-surface:#141414;--ui-surface-2:#1c1c1c;--ui-sidebar:#030303;--ui-text:#f5f5f5;--ui-muted:#a3a3a3;--ui-line:rgba(255,255,255,.13);--ui-accent:#e5e7eb;--ui-accent-2:#64748b;--ui-soft:rgba(255,255,255,.09); }
      .shell.theme-aurora { --ui-bg:#0c1324;--ui-surface:#15213a;--ui-surface-2:#202447;--ui-sidebar:#091225;--ui-text:#effaff;--ui-muted:#abc4d6;--ui-line:rgba(103,232,249,.18);--ui-accent:#06b6d4;--ui-accent-2:#a855f7;--ui-soft:rgba(34,211,238,.13); background:radial-gradient(circle at 92% 5%,rgba(168,85,247,.2),transparent 30%),radial-gradient(circle at 8% 95%,rgba(34,211,238,.12),transparent 34%),var(--ui-bg); }
      .shell.theme-light { --ui-bg:#f3f6fb;--ui-surface:#fff;--ui-surface-2:#e9eef7;--ui-sidebar:#fff;--ui-text:#172033;--ui-muted:#64748b;--ui-line:rgba(30,64,175,.14);--ui-accent:#2563eb;--ui-accent-2:#7c3aed;--ui-soft:rgba(37,99,235,.10); color-scheme:light; box-shadow:0 34px 100px rgba(15,23,42,.24); }
      .theme-light .brand b,.theme-light h2,.theme-light h3,.theme-light .side-tab b,.theme-light .stat-box b,.theme-light .signal b,.theme-light .drop-card b,.theme-light .pick-card b,.theme-light .pending-summary b,.theme-light .pending-summary strong,.theme-light .inv-card b,.theme-light .cardx-name,.theme-light .cardm-stat b { color:var(--ui-text)!important; }
      .theme-light .brand span,.theme-light p,.theme-light small,.theme-light .field span,.theme-light .stat-box span,.theme-light .stat-box small,.theme-light .source-preview,.theme-light .inv-card>span { color:var(--ui-muted)!important; }
      .theme-light button,.theme-light input,.theme-light textarea,.theme-light select { color:var(--ui-text); background:#fff; border-color:var(--ui-line); }
      .theme-light select option { color:#172033; background:#fff; }
      .theme-light .primary { color:#fff!important; }
      .theme-light .section-tab.active,.theme-light .settings-sub.active,.theme-light .sub-tab.active,.theme-light .inv-cards-tab.active,.theme-light .side-tab.active,.theme-light .side-subtab.active { color:var(--ui-text)!important; }
      .theme-light .side-tab.active .nav-icon { color:var(--ui-accent)!important; background:color-mix(in srgb,var(--ui-accent) 10%,transparent)!important; }
      .theme-light .cardx-modal,.theme-light .deck-modal,.theme-light .inv-confirm-modal { color:var(--ui-text); background:#f8fafc; }
      .theme-light .bp-host { color:#172033!important; }
      .theme-light :is(.empty,.worn-row,.inv-toolbar,.inv-same-group,.inv-method-block,.like-hist-row,.promo-hist-row,.people-hit,.mrow,.mlog-row,.mstat,.mslot,.norma-lock,.norma-server-card,.cards-run,.cardm-battle,.cardx-user,.cardx-src,.deck-status,.pack-stat) { color:var(--ui-text)!important; background:#fff!important; border-color:var(--ui-line)!important; }
      .theme-light :is(.inv-hint,.cards-hint,.like-hist-ch,.like-hist-time,.promo-hist-msg,.promo-hist-time,.people-tag,.mrow-meta,.mrow-tag,.mlog-row small,.cardm-stat span,.cardm-desc span,.cardx-meta,.cardx-desc,.cardx-foot,.cardx-user-tx small,.cardx-src small) { color:var(--ui-muted)!important; }
      .theme-light :is(.worn-row,.inv-toolbar,.inv-same-group,.inv-method-block,.like-hist-row,.promo-hist-row,.people-hit,.mrow,.mlog-row,.mstat,.mslot) b { color:var(--ui-text)!important; }
      .theme-light .theme-choice.active { color:#fff!important; background:linear-gradient(135deg,var(--ui-accent),var(--ui-accent-2))!important; }
      .theme-light .cardx-chip,.theme-light .cardx-btn,.theme-light .cardm-chip { color:#1e3a8a; background:#eff6ff; border-color:#bfdbfe; }
      .theme-light .cardx-chip b { color:#172033; }
      .theme-light .bp-host :is(.smbp-item,.smbp-section,.smbp-overview-panel,.smbp-daily-exp,.smbp-history,.smbp-queue,.smbp-overview-card,.smbp-overview-tile) { color:#172033!important; }
      .theme-light .bp-host :is(p,span,small,.smbp-muted,.smbp-subtitle) { color:#64748b!important; }

      @media (max-width: 900px) {
        .shell { grid-template-columns:1fr; grid-template-rows:auto minmax(0,1fr); }
        .sidebar { border-right: 0; border-bottom: 1px solid rgba(255,255,255,.08); }
        .sidebar { grid-template-rows:auto auto; padding-bottom:9px; }
        .sidebar-scroll { max-height:38vh; overflow:auto; padding-bottom:3px; }
        .side-group { display:block; margin-top:9px; width:auto; min-width:0; }
        .side-label { display:none; }
        .sub-status { margin:0 0 7px; }
        .side-nav-group { display:block; width:100%; margin:0; }
        .side-tab { width:100%; min-height:48px; margin:0; padding:8px 10px; }
        .side-tab .nav-icon { width:32px; height:32px; }
        .side-subnav { position:static; z-index:auto; min-width:0; margin:0 10px 9px 18px; padding:5px 0 0 13px; border:0; border-left:1px solid color-mix(in srgb,var(--ui-accent) 35%,var(--ui-line)); border-radius:0; background:transparent; box-shadow:none; }
        .overview, .grid.two, .card-drop-grid, .pick-grid, .deck-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @media (max-width: 560px) {
        .shell { width:calc(100vw - 12px); height:calc(100vh - 12px); border-radius:18px; }
        .brand { padding-bottom:8px; }
        .main-scroll { padding:14px; }
        .side-nav-group { width:100%; margin-right:0; }
        .theme-actions { grid-template-columns:repeat(2,minmax(0,1fr)); }
        .overview, .grid.two, .card-drop-grid, .pick-grid, .deck-grid, .deck-actions { grid-template-columns: 1fr; }
        .workspace-head, .now { flex-direction: column; align-items: stretch; }
        .inv-card-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
        .inv-same-group,.inv-method-block { padding:12px; }
        .inv-same-name { font-size:14px; }
        .inv-pair-card,.inv-pair-result { width:min(102px,27vw); border-radius:12px; }
        .inv-pair-flow { gap:8px; }
        .inv-pair-op { font-size:20px; }
        .cardx-cover { width:min(340px,82vw); }
        .cardm-cover { width:min(340px,82vw); }
      }
    `;
  }
})();
