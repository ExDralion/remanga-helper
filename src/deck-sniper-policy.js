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
