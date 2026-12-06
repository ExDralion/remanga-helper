const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function boot(initial = {}, respond = null, importScriptsOverride = null) {
  const data = structuredClone(initial); const messages = []; const alarmListeners = []; const storageChangedListeners = [];
  const alarms = new Map(); const calls = [];
  const event = () => ({ addListener() {}, removeListener() {} });
  const storage = {
    async get(keys, callback) {
      const result = typeof keys === 'string' ? { [keys]: data[keys] }
        : Array.isArray(keys) ? Object.fromEntries(keys.map(k => [k, data[k]])) : { ...keys, ...data };
      callback?.(structuredClone(result)); return structuredClone(result);
    },
    async set(value, callback) { Object.assign(data, structuredClone(value)); callback?.(); },
    async remove(key) { delete data[key]; }
  };
  const chrome = {
    runtime: { id: 'test-extension', onMessage: { addListener(fn) { messages.push(fn); } },
      onInstalled: event(), onStartup: event(), getManifest: () => ({ version: '0.9.0' }),
      sendMessage: async () => ({}), getURL: p => `chrome-extension://test-extension/${p}` },
    storage: { local: storage, sync: storage, onChanged: { addListener(fn) { storageChangedListeners.push(fn); }, removeListener() {} } },
    alarms: { onAlarm: { addListener(fn) { alarmListeners.push(fn); } },
      async create(name, spec) { alarms.set(name, spec); }, async clear(name) { alarms.delete(name); },
      async get(name) { return alarms.get(name); } },
    cookies: { get(_details, cb) { cb({ value: 'fake-test-cookie' }); } },
    tabs: { query: async () => [], onCreated: event(), onUpdated: event(), onRemoved: event() },
    scripting: { executeScript: async () => [] }
  };
  const context = vm.createContext({ chrome, console, structuredClone, URL, URLSearchParams,
    Response, Headers, Request, FormData, AbortController, TextEncoder, setTimeout, clearTimeout,
    setInterval, clearInterval, crypto: require('node:crypto').webcrypto,
    fetch: async (url, init = {}) => {
      const method = init.method || 'GET'; calls.push({ url, method });
      if (respond) {
        const response = await respond(String(url), init);
        if (response) return response;
      }
      if (String(url).includes('/users/current/')) return Response.json({ id: 1 });
      if (String(url).includes('/open/')) return Response.json({ cards: [{ id: 77, name: 'Test', rank: 'F', image: 'https://example.invalid/cover.png' }] });
      if (String(url).includes('/choose/')) return Response.json({ ok: true });
      throw Error(`Unexpected test request ${method} ${url}`);
    }
  });
  context.importScripts = file => {
    const clean = String(file).split('?')[0];
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', clean), 'utf8'), context, { filename: clean });
  };
  if (importScriptsOverride) {
    const baseImport = context.importScripts;
    context.importScripts = file => importScriptsOverride(file, baseImport);
  }
  context.importScripts('background.js');
  const send = msg => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error(`No response to ${msg.action}`)), 2000);
    for (const listener of messages) listener(msg, { tab: { url: 'https://remanga.org/' } }, result => { clearTimeout(timeout); resolve(result); });
  });
  await send({ action: 'rh_get_state' });
  return { data, calls, send, alarms, context, alarmListeners, storageChangedListeners };
}
test('complete worker imports every module and initializes without an account mutation', async () => {
  const x = await boot();
  assert.ok(x.context.SailorBootReport.every(row => row.ok), JSON.stringify(x.context.SailorBootReport));
  const expectedModules = Array.from(vm.runInContext('BOOT_MODULES', x.context));
  assert.deepEqual(Array.from(x.context.SailorBootReport, row => row.module).sort(), expectedModules.sort());
  assert.ok(x.context.SailorCityBackground, 'City Cards worker must be installed');
  assert.equal(x.context.SailorMurimBackground, undefined, 'retired Murim worker must not run beside City Cards');
  assert.equal((await x.send({ action: 'rh_get_state' })).ok, true);
  assert.equal(x.calls.filter(c => c.method !== 'GET').length, 0);
});

test('forest theme survives background settings normalization without account mutations', async () => {
  const x = await boot();
  const result = await x.send({ action: 'rh_save_settings', settings: { helperTheme: 'forest' } });
  assert.equal(result.ok, true);
  assert.equal(x.data['remanga-helper-state'].settings.helperTheme, 'forest');
  assert.equal(x.calls.filter(c => c.method !== 'GET').length, 0);
});

test('foreground automation is saved independently of an unconfigured background switch', async () => {
  const x = await boot({ 'remanga-helper-state': { settings: { normaAuto: false, normaAutoBg: false, normaAutoBgConfigured: false } } });
  await x.send({ action: 'rh_save_settings', settings: { normaAuto: true } });
  const settings = x.data['remanga-helper-state'].settings;
  assert.equal(settings.normaAuto, true);
  assert.equal(settings.normaAutoBg, false);
  assert.equal(settings.normaAutoBgConfigured, false);
});

test('worker retries a transient first-attempt import failure and boots anyway', async () => {
  // Имитирует инциденты 2026-10-22/23: первая попытка импорта модуля падает
  // (промах script-cache/сети при рестарте воркера), повторная входит штатно.
  // Без retry воркер остался бы без модуля.
  const attempted = new Set();
  const x = await boot({}, null, (file, plain) => {
    const clean = String(file).split('?')[0];
    if (clean !== 'background.js' && !attempted.has(clean)) {
      attempted.add(clean);
      throw Error('script resource cache miss');
    }
    return plain(file);
  });
  const expectedCount = vm.runInContext('BOOT_MODULES.length', x.context);
  assert.equal(attempted.size, expectedCount, 'каждый модуль должен был упасть ровно на первой попытке');
  assert.equal(x.context.SailorBootReport.filter(row => row.retry).length, expectedCount, JSON.stringify(x.context.SailorBootReport));
  assert.ok(x.context.SailorBootReport.filter(row => row.retry).every(row => row.ok), 'после retry все модули должны загрузиться');
  assert.ok(x.context.SailorBootReport.filter(row => !row.retry).every(row => !row.ok), 'первый проход обязан быть зафиксирован как неудачный');
  assert.equal((await x.send({ action: 'rh_get_state' })).ok, true, 'воркер обязан подняться после retry');
});

test('wiring of optional feature modules degrades instead of killing the worker', () => {
  // Падеж «ReMangaFeatures is not defined» на строке wiring накрывал весь
  // воркер; теперь сбой должен превращаться в заглушку + запись в отчёте.
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'background.js'), 'utf8');
  assert.match(source, /const guardWiring = /);
  assert.match(source, /guardWiring\('api-features\.js', 'ReMangaFeatures'/);
  assert.match(source, /guardWiring\('pack-covers\.js', 'ReMangaPackCovers'/);
  assert.match(source, /guardWiring\('task-receipts\.js', 'ReMangaTaskReceipts'/);
  assert.match(source, /guardWiring\('reading-queue\.js', 'ReMangaReadingQueue'/);
  assert.doesNotMatch(source, /importScripts\(moduleName \+ '\?v='/, 'кэш-бастер ?v= должен быть убран (два инцидента импорта)');
});

test('aggregate pack inventory loads lazily, opening resolves a real instance and adds ownership', async () => {
  const x = await boot({}, async url => {
    if (url.includes('/decks/aggregated/')) return Response.json({ results: [{ deck: { id: 5, name: 'Test' }, count: 2 }] });
    if (url.includes('/inventory/decks/?')) return Response.json({ results: [{ id: 701, deck: { id: 5 } }, { id: 702, deck: { id: 5 } }] });
    if (url.includes('/has_cards/')) return Response.json([77]);
  });
  const listed = await x.send({ action: 'rh_list_packs' });
  assert.equal(listed.ok, true);
  assert.equal(listed.data.packs[0].count, 2);
  assert.equal(listed.data.packs[0].instanceIds.length, 0);
  assert.equal(x.calls.some(c => c.url.includes('/inventory/decks/?')), false);
  const opened = await x.send({ action: 'rh_open_pack', deckId: 5 });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.data.pendingPack.deckInstanceId, 701);
  assert.equal(opened.data.pendingPack.cards[0].owned, null, 'opening must not wait for optional ownership');
  for(let i=0;i<30 && x.data['remanga-helper-state'].pendingPack.cards[0].owned===null;i++)await new Promise(r=>setTimeout(r,1));
  assert.equal(x.data['remanga-helper-state'].pendingPack.cards[0].owned,true);
  assert.equal(x.calls.filter(c=>c.url.includes('/inventory/decks/?')).length,1);
  assert.match(x.calls.find(c=>c.url.includes('/inventory/decks/?')).url,/deck_id=5/);
  assert.equal(x.calls.some(c => c.url.includes('/decks/5/open/')), false);
});

test('unsupported aggregate response falls back without hiding inventory', async () => {
  const x = await boot({}, async url => {
    if (url.includes('/decks/aggregated/')) return Response.json({ undocumented: true });
    if (url.includes('/inventory/decks/?')) return Response.json({ results: [{ id: 701, deck: { id: 5 } }] });
  });
  const listed = await x.send({ action: 'rh_list_packs' });
  assert.equal(listed.ok, true, JSON.stringify(listed));
  assert.equal(listed.data.packs[0].instanceIds[0], 701);
  assert.equal(listed.data.packsSource, 'instances');
});

test('notification receipts and dismissal survive a worker restart, repeated scans do not recount', async () => {
  const respond = async url => {
    if (url.includes('/notifications/')) return Response.json({ results: ['a', 'b'].map(uuid => ({
      uuid, type: 'you_got_something', card_id: 88, created_at: new Date(Date.now() - 3600000).toISOString()
    })) });
    if (url.includes('/inventory/cards/88/')) return Response.json({ id: 88, name: 'Test', rank: 'F' });
  };
  const x = await boot({ 'remanga-helper-state': { notificationAccounts: { '1': { since: Date.now() - 7200000, seen: [] } } } }, respond);
  await Promise.all([x.send({ action: 'rh_sync_card_notifications' }), x.send({ action: 'rh_sync_card_notifications' })]);
  let state = (await x.send({ action: 'rh_get_state' })).data;
  assert.equal(state.stats.newCardsFound, 2);
  assert.equal(state.stats.cardDropLog.length, 2);
  await x.send({ action: 'rh_dismiss_card_notice', ids: ['1:a'] });
  const again = await boot(x.data, respond);
  await again.send({ action: 'rh_sync_card_notifications' });
  state = (await again.send({ action: 'rh_get_state' })).data;
  assert.equal(state.stats.newCardsFound, 2);
  assert.deepEqual(Array.from(state.dismissedCardNotices), ['1:a']);
  assert.equal(again.calls.some(c => c.method !== 'GET'), false);
});

function sniperState(overrides = {}) {
  const startAt = Date.now() - 1000;
  return { 'remanga-helper-state': { deckSniperAccountId: '1', deckSniperProfiles: { '1': {
    enabled: true, targets: { '6428': { shopItemId: 6428, deckId: 244, name: 'Future', quantity: 2,
      maxUnitCost: 1500, startAt, status: 'armed', ...overrides } }
  } } } };
}

test('due deck sniper rechecks the exact item and purchases once in the service worker', async () => {
  let inventoryCount = 3;
  const x = await boot(sniperState(), async (url, init) => {
    if (url.includes('/shop/decks/?deck_id=244')) return Response.json({ results: [{ id: 6428, deck: { id: 244, name: 'Future' },
      cost: 1500, amount: 5000, can_be_sold: true, is_not_started: false }] });
    if (url.includes('/decks/aggregated/')) return Response.json({ results: [{ deck: { id: 244, name: 'Future' }, count: inventoryCount }] });
    if (url.includes('/shop/buy/6428/')) { inventoryCount += 2; return Response.json({ ok: true }); }
  });
  const state = (await x.send({ action: 'rh_deck_sniper_run' })).data;
  assert.equal(state.deckSniperProfiles['1'].targets['6428'].status, 'completed');
  assert.equal(state.deckSniperProfiles['1'].targets['6428'].purchased, 2);
  assert.equal(x.calls.filter(c => c.method === 'POST' && c.url.includes('/shop/buy/6428/')).length, 1);
  await x.send({ action: 'rh_deck_sniper_run' });
  assert.equal(x.calls.filter(c => c.method === 'POST' && c.url.includes('/shop/buy/6428/')).length, 1);
});

test('deck sniper blocks price change before any purchase request', async () => {
  const x = await boot(sniperState(), async url => {
    if (url.includes('/shop/decks/?deck_id=244')) return Response.json({ results: [{ id: 6428, deck: { id: 244, name: 'Future' },
      cost: 1600, amount: 5000, can_be_sold: true, is_not_started: false }] });
  });
  const state = (await x.send({ action: 'rh_deck_sniper_run' })).data;
  assert.equal(state.deckSniperProfiles['1'].targets['6428'].status, 'failed');
  assert.match(state.deckSniperProfiles['1'].targets['6428'].lastError, /Цена изменилась/);
  assert.equal(x.calls.some(c => c.method === 'POST'), false);
});

test('deck sniper postpones a due target after an account/network failure instead of hot-looping', async () => {
  const x = await boot(sniperState(), async url => {
    if (url.includes('/users/current/')) return new Response('temporary outage', { status: 503 });
  });
  const result = await x.send({ action: 'rh_deck_sniper_run' });
  assert.equal(result.ok, false);
  const row = x.data['remanga-helper-state'].deckSniperProfiles['1'].targets['6428'];
  assert.equal(row.status, 'waiting');
  assert.ok(row.retryAt >= Date.now() + 55000, String(row.retryAt));
  assert.ok(x.alarms.get('sailorm-deck-sniper').when >= row.retryAt);
  assert.equal(x.calls.some(c => c.method === 'POST'), false);
});

test('future catalogue can arm an exact quantity and schedules a wake without a site tab', async () => {
  const start = new Date(Date.now() + 3600000).toISOString();
  const x = await boot({}, async url => {
    if (url.includes('/shop/decks/?')) return Response.json({ results: [{ id: 6428, deck: { id: 244, name: 'Future' },
      cost: 1500, amount: 5000, can_be_sold: true, is_not_started: true, availability_start_date: start }] });
  });
  let state = (await x.send({ action: 'rh_deck_sniper_catalog' })).data;
  assert.equal(state.deckSniperProfiles['1'].catalog.length, 1);
  const configured = await x.send({ action: 'rh_deck_sniper_configure', shopItemId: 6428, quantity: 20, maxUnitCost: 999999, armed: true });
  assert.equal(configured.ok, true, JSON.stringify(configured));
  state = configured.data;
  assert.ok(state.deckSniperProfiles['1'].targets['6428'], JSON.stringify(state.deckSniperProfiles['1']));
  assert.equal(state.deckSniperProfiles['1'].targets['6428'].quantity, 20);
  assert.equal(state.deckSniperProfiles['1'].targets['6428'].maxUnitCost, 1500, 'price comes from the server, not the UI');
  await x.send({ action: 'rh_deck_sniper_toggle', enabled: true });
  assert.ok(x.alarms.has('sailorm-deck-sniper'));
  assert.equal(x.alarms.get('sailorm-deck-sniper-catalog').periodInMinutes, 60);
  assert.ok(x.alarms.get('sailorm-deck-sniper').when > Date.now());
  assert.equal(x.calls.some(c => c.method === 'POST'), false);
});

test('catalog refresh marks only decks discovered after the initial scan as new', async () => {
  const start = new Date(Date.now() + 3600000).toISOString();
  let scan = 0;
  const x = await boot({}, async url => {
    if (url.includes('/shop/decks/?is_event=0')) {
      scan += 1;
      const results = [{ id: 6428, deck: { id: 244, name: 'Known' }, cost: 1500, amount: 5000,
        can_be_sold: true, is_not_started: true, availability_start_date: start }];
      if (scan > 1) results.push({ id: 6500, deck: { id: 250, name: 'New deck' }, cost: 900, amount: 3000,
        can_be_sold: true, is_not_started: true, availability_start_date: start });
      return Response.json({ results });
    }
  });
  let state = (await x.send({ action: 'rh_deck_sniper_catalog' })).data;
  assert.equal(state.deckSniperProfiles['1'].catalog[0].newUntil, 0);
  state = (await x.send({ action: 'rh_deck_sniper_catalog' })).data;
  const fresh = state.deckSniperProfiles['1'].catalog.find(row => row.shopItemId === 6500);
  assert.ok(fresh.newUntil > Date.now());
  assert.match(state.deckSniperProfiles['1'].logs[0].message, /New deck.*3[\s\u00a0]?000.*900/);
});

test('sniper discovers both current limited packs after manual purchases without arming or buying them',async()=>{
  const start=new Date(Date.now()-3600000).toISOString();
  const x=await boot({},async url=>{
    if(url.includes('/shop/decks/?'))return Response.json({next:null,results:[
      {id:5645,deck:{id:10,name:'Permanent'},cost:500,amount:null,can_be_sold:true},
      {id:6504,deck:{id:277,name:'Мозаика Желаний'},cost:500,amount:262821,can_be_sold:true,availability_start_date:start,is_bought:true},
      {id:6488,deck:{id:273,name:'Грань Фантазий'},cost:300,amount:76904,can_be_sold:true,availability_start_date:start,is_bought:true}
    ]});
  });
  const reply=await x.send({action:'rh_deck_sniper_catalog'});
  assert.equal(reply.ok,true);
  const profile=reply.data.deckSniperProfiles['1'];
  assert.deepEqual(Array.from(profile.catalog,d=>d.shopItemId).sort(),[6488,6504]);
  assert.deepEqual(Object.keys(profile.targets),[]);
  assert.equal(profile.enabled,false);
  assert.equal(x.calls.some(c=>c.method!=='GET'),false);
});

test('a current limited pack can be explicitly queued but a catalogue refresh never queues it automatically',async()=>{
  const x=await boot({},async url=>{
    if(url.includes('/shop/decks/?'))return Response.json({next:null,results:[
      {id:6504,deck:{id:277,name:'Current'},cost:500,amount:200,can_be_sold:true,availability_start_date:new Date(Date.now()-60000).toISOString()}
    ]});
  });
  await x.send({action:'rh_deck_sniper_catalog'});
  const result=await x.send({action:'rh_deck_sniper_configure',shopItemId:6504,quantity:2,maxUnitCost:500,armed:true});
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.data.deckSniperProfiles['1'].targets['6504'].quantity,2);
  assert.equal(result.data.deckSniperProfiles['1'].targets['6504'].status,'armed');
  assert.equal(x.calls.some(c=>c.method==='POST'),false,'disabled autopurchase never spends on queue configuration');
});

test('sniper catalogue rejects withdrawn, expired and sold out future listings even if the server filter returns them',async()=>{
  const start=new Date(Date.now()+3600000).toISOString(),raw={id:6428,deck:{id:244,name:'Future'},cost:1500,amount:100,can_be_sold:true,is_not_started:true,availability_start_date:start};
  const x=await boot({},async url=>url.includes('/shop/decks/?')?Response.json({results:[raw,{...raw,id:2,can_be_sold:false},{...raw,id:3,is_expired:true},{...raw,id:4,is_sold_out:true},{...raw,id:5,amount:0},{...raw,id:6,can_be_sold:undefined},{...raw,id:7,cost:null}]}):null);
  const state=(await x.send({action:'rh_deck_sniper_catalog'})).data;
  assert.deepEqual([...state.deckSniperProfiles['1'].catalog.map(i=>i.shopItemId)],[6428]);assert.equal(x.calls.some(c=>c.method==='POST'),false);
});

test('queue selection rechecks the exact current item and rejects a withdrawal or price rise without spending',async()=>{
  for(const changed of [{can_be_sold:false},{cost:2000}]){
    const raw={id:6428,deck:{id:244,name:'Future'},cost:1500,amount:100,can_be_sold:true,is_not_started:true,availability_start_date:new Date(Date.now()+3600000).toISOString()};
    const x=await boot({},async url=>url.includes('/shop/decks/?')?Response.json({results:[url.includes('deck_id=')?{...raw,...changed}:raw]}):null);
    await x.send({action:'rh_deck_sniper_catalog'});
    const result=await x.send({action:'rh_deck_sniper_configure',shopItemId:6428,quantity:10,maxUnitCost:1500,armed:true});
    assert.equal(result.ok,false);assert.equal(x.calls.some(c=>c.method==='POST'),false);
  }
});

test('catalogue refresh cancels a revoked queued future release and never raises an armed price limit',async()=>{
  for(const withdrawn of [true,false]){
    const raw={id:6428,deck:{id:244,name:'Future'},cost:2000,amount:100,can_be_sold:!withdrawn,is_not_started:true,availability_start_date:new Date(Date.now()+3600000).toISOString()};
    const initial=sniperState();initial['remanga-helper-state'].deckSniperProfiles['1'].targets['6428'].startAt=Date.now()+3600000;
    const x=await boot(initial,async url=>url.includes('/shop/decks/?')?Response.json({results:withdrawn&&!url.includes('deck_id=')?[]:[raw]}):null);
    const state=(await x.send({action:'rh_deck_sniper_catalog'})).data,target=state.deckSniperProfiles['1'].targets['6428'];
    assert.equal(target.status,'failed');assert.equal(target.maxUnitCost,1500);assert.equal(x.calls.some(c=>c.method==='POST'),false);
  }
});
test('fresh interrupted reader is recovered without waiting for a two-minute stale threshold', async () => {
  const saved = { type: 'reading', runId: 'old', resumable: true, accountId: 1,
    startedAt: Date.now(), done: 3, remainingPlan: [{ id: 4 }] };
  const x = await boot({ 'remanga-helper-state': { running: saved } });
  const state = (await x.send({ action: 'rh_get_state' })).data;
  assert.equal(state.running, null); assert.equal(state.resumeRun.done, 3);
  assert.equal(state.resumeRun.remainingPlan[0].id, 4);
  assert.ok(x.alarms.has('rh-resume-run'));
  await x.send({ action: 'rh_stop' });
  assert.equal(x.data['remanga-helper-state'].resumeRun, null);
  assert.equal(x.alarms.has('rh-resume-run'), false);
  const again = await boot(x.data);
  assert.equal(again.alarms.has('rh-resume-run'), false);
});
test('old nonresumable runs are not silently restarted or erased with their statistics', async () => {
  const x = await boot({ 'remanga-helper-state': { running: { type: 'reading', startedAt: Date.now() }, stats: { chaptersRead: 12 } } });
  const state = (await x.send({ action: 'rh_get_state' })).data;
  assert.equal(state.running, null); assert.equal(state.stats.chaptersRead, 12);
  assert.equal(x.alarms.has('rh-resume-run'), false);
});
test('concurrent settings updates preserve both patches in actual worker storage', async () => {
  const x = await boot();
  await Promise.all([x.send({ action: 'rh_save_settings', settings: { chapterCount: 9 } }),
    x.send({ action: 'rh_save_settings', settings: { chapterDelayMs: 1300 } })]);
  const state = (await x.send({ action: 'rh_get_state' })).data;
  assert.equal(state.settings.chapterCount, 9); assert.equal(state.settings.chapterDelayMs, 1300);
});
test('enabling background daily norm installs a three-minute service-worker alarm', async () => {
  const x = await boot();
  x.data['remanga-helper-state'] = { settings: { normaAutoBg: true } };
  const before = { 'remanga-helper-state': { oldValue: { settings: { normaAutoBg: false } },
    newValue: { settings: { normaAutoBg: true } } } };
  for (const listener of x.storageChangedListeners) listener(before, 'local');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(x.alarms.get('sailorm-norma-auto')?.periodInMinutes, 3);
});
test('completed background norm stops polling until the next 00:00 MSK reset', async () => {
  const x = await boot({ 'remanga-helper-state': { settings: { normaAutoBg: true } } });
  x.alarms.set('sailorm-norma-auto', { periodInMinutes: 3 });
  const marked = await x.send({ action: 'rh_set_norma_lock', locked: true });
  assert.equal(marked.ok, true, JSON.stringify(marked));
  assert.equal(x.alarms.has('sailorm-norma-auto'), false);
  const resetAt = x.alarms.get('sailorm-norma-next-day')?.when;
  assert.ok(Number.isFinite(resetAt) && resetAt > Date.now());
  assert.equal(new Date(resetAt).toISOString().slice(11), '21:00:00.000Z');
  assert.equal(x.data['remanga-helper-state'].lightning.normaAutoBgDoneDay,
    x.data['remanga-helper-state'].lightning.day);
  await x.send({ action: 'rh_set_norma_lock', locked: false });
  assert.equal(x.alarms.get('sailorm-norma-auto')?.periodInMinutes, 3);
  assert.equal(x.alarms.has('sailorm-norma-next-day'), true, 'the 00:00 reset remains scheduled while unfinished');
});
test('pack double-click opens once, retains server choices, then chooses once', async () => {
  const x = await boot({ 'remanga-helper-state': { packsAccountId: 1, packs: [{ id: 5, name: 'Test pack', count: 2, instanceIds: [7, 8] }] } });
  const opened = await Promise.all([x.send({ action: 'rh_open_pack', deckId: 5 }), x.send({ action: 'rh_open_pack', deckId: 5 })]);
  assert.ok(opened.every(r => r.ok), JSON.stringify(opened));
  assert.equal(x.calls.filter(c => c.url.includes('/open/')).length, 1);
  assert.equal(x.data['remanga-helper-state'].pendingPack.cards[0].id, 77);
  const chosen = await x.send({ action: 'rh_choose_pack_card', cardId: 77 });
  assert.equal(chosen.ok, true, JSON.stringify(chosen));
  assert.equal(x.data['remanga-helper-state'].pendingPack, null);
  assert.equal(x.data['remanga-helper-state'].packs[0].count, 1);
  assert.equal(x.data['remanga-helper-state'].stats.packsOpened, 1);
});
test('pack choices not returned by the server cannot be submitted', async () => {
  const x = await boot({ 'remanga-helper-state': { pendingPack: { accountId: 1, deckInstanceId: 7, cards: [{ id: 77 }] } } });
  const result = await x.send({ action: 'rh_choose_pack_card', cardId: 78 });
  assert.equal(result.ok, false);
  assert.equal(x.calls.filter(c => c.method === 'POST').length, 0);
});
test('farm restart retains the remaining budget even between batches', async () => {
  const x = await boot({ 'remanga-helper-state': { farmSession: { accountId: 1, startedAt: Date.now(),
    maxChapters: 40, readTotal: 12, options: { continuous: true } } } });
  const state = (await x.send({ action: 'rh_get_state' })).data;
  assert.equal(state.resumeRun.type, 'farm'); assert.equal(state.resumeRun.options.maxChapters, 28);
  assert.ok(x.alarms.has('rh-resume-run'));
});
test('account-scoped battlepass settings from concurrent tabs do not overwrite each other', async () => {
  const x = await boot();
  await Promise.all([x.send({ action: 'rh_bp_settings', accountId: 1, scopedPatch: { chapterHistory: [1] } }),
    x.send({ action: 'rh_bp_settings', accountId: 2, scopedPatch: { chapterHistory: [2] } })]);
  assert.deepEqual(x.data['smbp-settings'].accountProfiles['1'].chapterHistory, [1]);
  assert.deepEqual(x.data['smbp-settings'].accountProfiles['2'].chapterHistory, [2]);
});
test('a stopped farm is not recovered on the next worker boot', async () => {
  const x = await boot({ 'remanga-helper-state': {
    stopRequested: true, running: { type: 'cards', runId: 'old', resumable: true, startedAt: Date.now() },
    farmSession: { accountId: 1, maxChapters: 40, readTotal: 12, options: { continuous: true } }
  } });
  assert.equal(x.alarms.has('rh-resume-run'), false);
});
test('farm until card is not resumed after an already confirmed drop', async () => {
  const x = await boot({ 'remanga-helper-state': { stats: { lastCardDrop: { time: 2000 } },
    running: { type: 'cards', runId: 'old', resumable: true, startedAt: 1000 },
    farmSession: { accountId: 1, startedAt: 1000, maxChapters: 40, readTotal: 12, options: { continuous: false } }
  } });
  assert.equal(x.alarms.has('rh-resume-run'), false);
  assert.equal(x.data['remanga-helper-state'].farmSession, null);
});
test('worker refuses to choose a saved pack belonging to another account', async () => {
  const x = await boot({ 'remanga-helper-state': { pendingPack: { accountId: 2, deckInstanceId: 7, cards: [{ id: 77 }] } } });
  const result = await x.send({ action: 'rh_choose_pack_card', cardId: 77 });
  assert.equal(result.ok, false);
});

test('worker rejects Telegram preview URLs outside t.me channel paths', async () => {
  const x = await boot();
  const result = await x.send({ action: 'rh_fetch_tg', url: 'https://example.com/?redirect=https://t.me/s/Remanga' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Telegram/);
});

test('switching back to a loaded customization catalog reuses the same public item metadata',async()=>{
 const x=await boot({},async url=>url.includes('/api/v2/shop/?')?Response.json({results:[{id:55,image_item:{name:'Frame',image:{mid:'/media/frame.png'}}}],next:null}):null);
 const a=await x.send({action:'rh_list_shop_items',type:'frame',pages:4});
 const before=x.calls.filter(row=>String(row.url).includes('/api/v2/shop/?')).length;
 const b=await x.send({action:'rh_list_shop_items',type:'frame',pages:4});
 assert.equal(a.ok,true);assert.equal(b.ok,true);assert.equal(x.calls.filter(row=>String(row.url).includes('/api/v2/shop/?')).length,before);
});


test('opened cards are returned before a slow ownership request; late enrichment cannot revive a chosen pack', async()=>{
 let release,entered=false;
 const gate=new Promise(resolve=>release=resolve);
 const x=await boot({'remanga-helper-state':{packsAccountId:1,packs:[{id:5,name:'Test',count:2,instancesLoaded:true,instanceIds:[701,702]}]}},async url=>{
  if(url.includes('/has_cards/')){entered=true;await gate;return Response.json([77]);}
 });
 const opened=await x.send({action:'rh_open_pack',deckId:5,accountId:1});
 assert.equal(opened.ok,true);assert.equal(entered,true);
 assert.equal(opened.data.pendingPack.cards[0].id,77);assert.equal(opened.data.pendingPack.cards[0].owned,null);
 const chosen=await x.send({action:'rh_choose_pack_card',cardId:77});
 assert.equal(chosen.ok,true);assert.equal(chosen.data.pendingPack,null);
 release();await new Promise(resolve=>setTimeout(resolve,25));
 assert.equal(x.data['remanga-helper-state'].pendingPack,null,'late optional GET must not restore old choices');
 assert.equal(x.data['remanga-helper-state'].packs[0].count,1);
 assert.equal(x.calls.filter(c=>c.method==='POST').length,2);
});

test('opening uses the selected deck filter and refuses unrelated instances without consuming a pack',async()=>{
 const x=await boot({'remanga-helper-state':{packsAccountId:1,packs:[{id:5,name:'Test',count:2,instancesLoaded:false,instanceIds:[]}]}},async url=>{
  if(url.includes('/inventory/decks/?')){assert.match(url,/user_id=1&deck_id=5/);return Response.json({results:[{id:801,deck:{id:6}}]});}
 });
 const result=await x.send({action:'rh_open_pack',deckId:5,accountId:1});
 assert.equal(result.ok,false);assert.equal(x.calls.some(c=>c.method==='POST'),false);
});

test('series reuses pending choices and never opens a different deck or account',async()=>{
 const x=await boot({'remanga-helper-state':{pendingPack:{accountId:1,deckId:5,deckInstanceId:701,cards:[{id:77}]}}});
 const resumed=await x.send({action:'rh_open_pack',deckId:5,accountId:1});assert.equal(resumed.ok,true);
 const wrongDeck=await x.send({action:'rh_open_pack',deckId:6,accountId:1});assert.equal(wrongDeck.ok,false);
 const wrongOwner=await x.send({action:'rh_open_pack',deckId:5,accountId:2});assert.equal(wrongOwner.ok,false);
 assert.equal(x.calls.some(c=>c.method==='POST'),false);
});

test('a premium choice requires the current server subscription, not a stale UI flag',async()=>{
 const x=await boot({'remanga-helper-state':{pendingPack:{accountId:1,deckId:5,deckInstanceId:701,premiumAvailable:true,cards:[{id:77,premium:true}]}}});
 const result=await x.send({action:'rh_choose_pack_card',cardId:77});
 assert.equal(result.ok,false);assert.match(result.error,/Premium/);assert.equal(x.calls.some(c=>c.method==='POST'),false);
});

test('preview loads only metadata, returns the native fixed pool, and fences an account switch',async()=>{
 let owner=1,switchDuringRead=false;
 const x=await boot({},async url=>{
  if(url.includes('/users/current/'))return Response.json({id:owner});
  if(url.includes('/shop/decks/5/')){if(switchDuringRead)owner=2;return Response.json({id:5,name:'Deck',type:'standart',description:'Pool',cover:{high:'/media/deck.webp'},cards:[{id:77,rank:'rank_a',cover:{high:'/media/card.webp'},character:{name:'Name'},title:{main_name:'Title'}}]});}
 });
 const preview=await x.send({action:'rh_deck_pool',deckId:5,accountId:1});assert.equal(preview.ok,true);
 assert.equal(preview.data.accountId,1);assert.equal(preview.data.cards[0].name,'Name');assert.equal(preview.data.cards[0].title,'Title');
 switchDuringRead=true;
 const switched=await x.send({action:'rh_deck_pool',deckId:5,accountId:1});assert.equal(switched.ok,false);
 assert.equal(x.calls.some(c=>c.method!=='GET'),false);
});
