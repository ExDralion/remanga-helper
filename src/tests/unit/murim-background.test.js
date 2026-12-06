const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MurimEngine,
  normalizeConfig,
  initialState,
  installChromeBridge,
  ALARM_NAME,
  PVP_ALARM_NAME,
  CALENDAR_ALARM_NAME,
  CALENDAR_RESET_ALARM_NAME,
  CALENDAR_PERIOD_MINUTES,
  murimCalendarDayKey,
  nextMurimCalendarBoundaryMs,
  murimCalendarBoundaryForDay
} = require('../../murim-background.js');

function memoryStorage(seed = {}) {
  let value = initialState(seed);
  return {
    async get() { return structuredClone(value); },
    async set(next) { value = structuredClone(next); },
    value() { return structuredClone(value); }
  };
}

function createModel(overrides = {}) {
  return {
    profile: {
      energy_current: 30,
      energy_max: 30,
      awakening_energy: 20,
      full_reroll_energy: 20,
      pvp_cooldown_seconds: 0,
      ...(overrides.profile || {})
    },
    squad: { slot_ids: [1, 2, 3, 4, 5], squad_power: 150 },
    cards: [
      { id: 1, power: 10, is_awakened: true, is_broken: false, skill: { id: 1 } },
      { id: 2, power: 20, is_awakened: true, is_broken: false, skill: { id: 2 } },
      { id: 3, power: 30, is_awakened: true, is_broken: false, skill: { id: 3 } },
      { id: 4, power: 40, is_awakened: true, is_broken: false, skill: { id: 4 } },
      { id: 5, power: 50, is_awakened: true, is_broken: false, skill: { id: 5 } }
    ],
    locations: [],
    daily: [],
    giftCalendar: [],
    openedGiftCalendar: [],
    subscription: { state: 'offer', active: null },
    runs: [],
    pvpHistory: [],
    potions: [],
    catState: { unlocked: true, stars_by_level: { 1: 5 }, scrolls: [] },
    catLevels: [],
    catRuns: [],
    rewards: {},
    posts: [],
    ...overrides
  };
}

function fakeRequest(model, hooks = {}) {
  return async (path, options = {}) => {
    const method = options.method || 'GET';
    model.posts.push({ path, method, body: structuredClone(options.body || null) });
    if (method === 'GET') {
      if (options.base?.includes('/api/v2/events/') && path === 'advent-calendar/') return { results: structuredClone(model.giftCalendar), next: null };
      if (options.base?.includes('/api/v2/events/') && path === 'advent-calendar/opens/') return { results: structuredClone(model.openedGiftCalendar), next: null };
      if (options.base?.includes('/api/v2/') && path === 'subscription/') return structuredClone(model.subscription);
      if (options.base?.includes('/api/v2/inventory/cards/')) {
        const id = Number(String(path).replace(/\D/g, ''));
        const card = model.cards.find(item => Number(item.id) === id);
        if (!card) throw new Error(`Missing inventory card ${id}`);
        return structuredClone(card);
      }
      if (path === 'profile/') return structuredClone(model.profile);
      if (path === 'squad/') return structuredClone(model.squad);
      if (path === 'cards/') return { results: structuredClone(model.cards), next: null };
      if (path === 'locations/') return structuredClone(model.locations);
      if (path === 'daily/') return structuredClone(model.daily);
      if (path === 'runs/') return { results: structuredClone(model.runs), next: null };
      if (path === 'pvp/history/') return { results: structuredClone(model.pvpHistory), next: null };
      if (path === 'potions/') return structuredClone(model.potions);
      if (path === 'catacombs/state/') return structuredClone(model.catState);
      if (path === 'catacombs/levels/') return structuredClone(model.catLevels);
      if (path === 'catacombs/runs/') return { results: structuredClone(model.catRuns), next: null };
      if (path === 'rewards/') return structuredClone(model.rewards);
      throw new Error(`Unhandled GET ${path}`);
    }
    if (path === 'squad/slot/') {
      const target = options.body.position - 1;
      const existing = model.squad.slot_ids.findIndex(id => String(id) === String(options.body.inventory_card_id));
      if (existing >= 0) {
        const error = new Error('card is already assigned to another slot');
        error.status = 400;
        throw error;
      }
      model.squad.slot_ids[target] = options.body.inventory_card_id;
      return structuredClone(model.squad);
    }
    const dailyMatch = path.match(/^daily\/(\d+)\/claim\/$/);
    if (dailyMatch) {
      const task = model.daily.find(item => String(item.id) === dailyMatch[1]);
      task.is_claimed = true;
      return { ok: true };
    }
    if (options.base?.includes('/api/v2/events/') && path === 'advent-calendar/') {
      const entry = model.giftCalendar.find(item => String(item.id) === String(options.body.calendar_id));
      if (!entry || model.openedGiftCalendar.some(item => String(item.calendar?.id) === String(entry.id))) {
        const error = new Error('Calendar reward is not available');
        error.status = 400;
        throw error;
      }
      model.openedGiftCalendar.push({ calendar: structuredClone(entry) });
      return { ok: true };
    }
    const raidMatch = path.match(/^locations\/(\d+)\/raid\/$/);
    if (raidMatch) {
      const location = model.locations.find(item => String(item.id) === raidMatch[1]);
      const firstClear = !location.cleared;
      model.profile.energy_current -= location.energy_cost;
      location.cleared = true;
      if (firstClear && hooks.firstClear) hooks.firstClear(model, location);
      const result = { id: model.runs.length + 1, status: 'won', event_points_earned: 7 };
      model.runs.unshift(result);
      if (hooks.raidAfterApply) return hooks.raidAfterApply(result);
      return structuredClone(result);
    }
    if (path === 'pvp/match/') {
      const result = hooks.pvpResult || { result: { won: true, cooldown_seconds: 30 } };
      model.profile.pvp_cooldown_seconds = 30;
      model.pvpHistory.unshift({ id: model.pvpHistory.length + 1, won: result.result?.won });
      return structuredClone(result);
    }
    if (path === 'enhance/' && options.base?.includes('/api/v2/inventory/cards/')) {
      const card = model.cards.find(item => Number(item.id) === Number(options.body.inventory_card_id));
      if (!card) throw new Error('Missing enhance card');
      if (hooks.enhanceFailure) {
        card.is_broken = true;
        return { success: false, card: structuredClone(card) };
      }
      card.enhancement = Number(card.enhancement || 0) + 1;
      card.power = Number(card.power || 0) + 10;
      return { success: true, card: structuredClone(card) };
    }
    const potionMatch = path.match(/^potions\/(\d+)\/use\/$/);
    if (potionMatch) {
      const potion = model.potions.find(item => String(item.id) === potionMatch[1]);
      potion.quantity -= 1;
      model.profile.energy_current = Math.min(model.profile.energy_max, model.profile.energy_current + potion.energy_restore);
      return { ok: true };
    }
    const catEnter = path.match(/^catacombs\/levels\/(\d+)\/enter\/$/);
    if (catEnter) {
      if (hooks.catEnter) return hooks.catEnter(Number(catEnter[1]), options.body);
      const run = { id: model.catRuns.length + 1, level: Number(catEnter[1]) };
      model.catRuns.unshift(run);
      return { kind: 'battle', battle: { winner: 'player' }, rewards: [] };
    }
    const mini = path.match(/^catacombs\/mini-game\/(\d+)\/resolve\/$/);
    if (mini) {
      model.catState.pending_mini_game = null;
      model.catRuns.unshift({ id: model.catRuns.length + 1, mini: Number(mini[1]) });
      return { battle: { winner: options.body.outcome ? 'player' : 'enemy' }, rewards: [] };
    }
    throw new Error(`Unhandled POST ${path}`);
  };
}

function engineFor(model, storage = memoryStorage(), hooks = {}) {
  let clock = 1_700_000_000_000;
  return {
    storage,
    engine: new MurimEngine({
      request: fakeRequest(model, hooks),
      storage,
      sleep: async () => {},
      now: () => ++clock,
      random: () => 0.25
    })
  };
}

test('normalizes unsafe and out-of-range configuration', () => {
  const config = normalizeConfig({
    enabled: 1,
    raidMode: 'unknown',
    maxRaidsPerCycle: 500,
    pvpBackoffMinutes: 999,
    requestDelayMs: 1,
    catacombStars: 9,
    catacombMiniGamePolicy: 'invalid'
  });
  assert.equal(config.enabled, false);
  assert.equal(config.raidMode, 'safe');
  assert.equal(config.maxRaidsPerCycle, 60);
  assert.equal(config.pvpBackoffMinutes, 120);
  assert.equal(config.requestDelayMs, 250);
  assert.equal(config.catacombStars, 5);
  assert.equal(config.catacombMiniGamePolicy, 'pause');
});

test('optimizes squad with the five strongest valid awakened cards', async () => {
  const model = createModel({
    squad: { slot_ids: [1, 2, 3, 4, 5], squad_power: 150 },
    cards: [
      ...createModel().cards,
      { id: 6, power: 100, is_awakened: true, is_broken: false, skill: { id: 6 } },
      { id: 7, power: 1000, is_awakened: false, is_broken: false, skill: { id: 7 } },
      { id: 8, power: 900, is_awakened: true, is_broken: true, skill: { id: 8 } }
    ]
  });
  const { engine } = engineFor(model);
  const result = await engine.optimizeSquad(normalizeConfig());
  assert.equal(result.changed, 7);
  assert.equal(result.complete, true);
  assert.deepEqual(model.squad.slot_ids, [6, 5, 4, 3, 2]);
});

test('puts durable cards in front and delays fragile support without sacrificing power', () => {
  const model = createModel({
    cards: [
      { id: 1, power: 100, health_effective: 100, defense_effective: 10, is_awakened: true, is_broken: false, skill: { code: 'restoration_breath' } },
      { id: 2, power: 99, health_effective: 500, defense_effective: 40, is_awakened: true, is_broken: false, skill: { id: 2 } },
      { id: 3, power: 98, health_effective: 450, defense_effective: 30, is_awakened: true, is_broken: false, skill: { id: 3 } },
      { id: 4, power: 97, health_effective: 200, defense_effective: 10, is_awakened: true, is_broken: false, skill: { id: 4 } },
      { id: 5, power: 96, health_effective: 180, defense_effective: 10, is_awakened: true, is_broken: false, skill: { code: 'crimson_beast_fury' } },
      { id: 6, power: 95, health_effective: 1000, defense_effective: 100, is_awakened: true, is_broken: false, skill: { id: 6 } }
    ]
  });
  const { engine } = engineFor(model);
  assert.deepEqual(engine.arrangeSquad(model.cards).map(card => card.id), [2, 3, 4, 5, 1]);
});

test('safe raid spends energy only on the highest allowed location', async () => {
  const model = createModel({
    profile: { energy_current: 12, energy_max: 30 },
    locations: [
      { id: 1, order: 1, name: 'low', unlocked: true, forecast: 'guaranteed', energy_cost: 5, cleared: true },
      { id: 2, order: 2, name: 'high', unlocked: true, forecast: 'high', energy_cost: 7, cleared: true },
      { id: 3, order: 3, name: 'risky', unlocked: true, forecast: 'low', energy_cost: 8, cleared: true }
    ]
  });
  const { engine } = engineFor(model);
  const result = await engine.runRaids(normalizeConfig({ maxRaidsPerCycle: 5 }));
  assert.equal(result.won, 1);
  const raids = model.posts.filter(item => item.method === 'POST' && item.path.includes('/raid/'));
  assert.equal(raids.length, 1);
  assert.equal(raids[0].path, 'locations/2/raid/');
});

test('power ratio blocks unsafe raids and safe mode requires the guaranteed threshold', () => {
  const { engine } = engineFor(createModel());
  const location = { unlocked: true, boss_power: 1000, forecast: 'guaranteed' };
  assert.equal(engine.raidAllowed(location, normalizeConfig({ raidMode: 'safe' }), 1199), false);
  assert.equal(engine.raidAllowed(location, normalizeConfig({ raidMode: 'safe' }), 1200), true);
  assert.equal(engine.raidAllowed(location, normalizeConfig({ raidMode: 'max' }), 799), false);
  assert.equal(engine.raidAllowed(location, normalizeConfig({ raidMode: 'max' }), 800), true);
});

test('prioritizes a safe first clear and reloads server energy refill immediately', async () => {
  const model = createModel({
    profile: { energy_current: 10, energy_max: 30 },
    squad: { slot_ids: [1, 2, 3, 4, 5], squad_power: 1200 },
    locations: [
      { id: 1, order: 1, unlocked: true, cleared: true, boss_power: 500, energy_cost: 5, event_points_reward_repeat: 100 },
      { id: 2, order: 2, unlocked: true, cleared: false, boss_power: 1000, energy_cost: 10, event_points_reward_repeat: 1 }
    ]
  });
  const { engine } = engineFor(model, memoryStorage(), {
    firstClear(current) {
      current.profile.energy_max = 40;
      current.profile.energy_current = 40;
    }
  });
  const result = await engine.runRaids(normalizeConfig({ maxRaidsPerCycle: 2, raidMode: 'safe' }));
  const raids = model.posts.filter(item => item.method === 'POST' && item.path.includes('/raid/'));
  assert.deepEqual(raids.map(item => item.path), ['locations/2/raid/', 'locations/1/raid/']);
  assert.equal(result.energy, 35);
});

test('ambiguous raid response is reconciled and never posted twice', async () => {
  const model = createModel({
    profile: { energy_current: 7, energy_max: 30 },
    locations: [{ id: 9, order: 1, name: 'one', unlocked: true, forecast: 'guaranteed', energy_cost: 7, cleared: true }]
  });
  const timeout = new Error('socket closed');
  timeout.status = 0;
  const { engine, storage } = engineFor(model, memoryStorage(), {
    raidAfterApply() { throw timeout; }
  });
  const result = await engine.runRaids(normalizeConfig({ maxRaidsPerCycle: 2 }));
  assert.equal(result.won, 1);
  assert.equal(model.posts.filter(item => item.method === 'POST' && item.path.includes('/raid/')).length, 1);
  assert.equal(storage.value().pendingAction, null);
  assert.equal(storage.value().metrics.reconciledActions, 1);
});

test('claims only completed and unclaimed daily tasks', async () => {
  const model = createModel({
    daily: [
      { id: 1, progress: 5, target_value: 5, is_claimed: false },
      { id: 2, progress: 4, target_value: 5, is_claimed: false },
      { id: 3, progress: 5, target_value: 5, is_claimed: true }
    ]
  });
  const { engine } = engineFor(model);
  const result = await engine.claimDaily(normalizeConfig());
  assert.equal(result.claimed, 1);
  assert.equal(model.daily[0].is_claimed, true);
  assert.equal(model.posts.filter(item => item.method === 'POST').length, 1);
});

test('claims the current gift-calendar reward and only the previous day for active premium', async () => {
  const today = murimCalendarDayKey(1_700_000_000_001);
  const yesterday = new Date(Date.parse(`${today}T00:00:00.000Z`) - 86400000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86400000).toISOString().slice(0, 10);
  const model = createModel({
    giftCalendar: [
      { id: 11, reward_date: today, coins_rewards: 100 },
      { id: 12, reward_date: yesterday, tickets_rewards: 1 },
      { id: 13, reward_date: tomorrow, coins_rewards: 200 }
    ]
  });
  const { engine, storage } = engineFor(model);
  const freeResult = await engine.claimGiftCalendar(normalizeConfig());
  assert.equal(freeResult.claimed, 1);
  assert.equal(freeResult.confirmed, true);
  assert.equal(freeResult.day, today);
  assert.deepEqual(model.openedGiftCalendar.map(item => item.calendar.id), [11]);
  assert.equal(storage.value().metrics.giftCalendarClaimed, 1);

  model.subscription = { state: 'active', active: { subscription_type: 1 } };
  const premiumResult = await engine.claimGiftCalendar(normalizeConfig());
  assert.equal(premiumResult.claimed, 1);
  assert.deepEqual(model.openedGiftCalendar.map(item => item.calendar.id), [11, 12]);
  assert.equal(model.posts.filter(item => item.method === 'POST' && item.path === 'advent-calendar/').length, 2);
});

test('Murim calendar uses the 02:00 Moscow boundary and retries only until server confirmation', () => {
  const beforeTwoMsk = Date.parse('2026-10-08T22:59:00.000Z');
  const atTwoMsk = Date.parse('2026-10-08T23:00:00.000Z');
  assert.equal(murimCalendarDayKey(beforeTwoMsk), '2026-10-09');
  assert.equal(murimCalendarDayKey(atTwoMsk), '2026-10-09');
  assert.equal(nextMurimCalendarBoundaryMs(beforeTwoMsk), atTwoMsk);
  assert.equal(murimCalendarBoundaryForDay('2026-10-09'), atTwoMsk);
  assert.equal(nextMurimCalendarBoundaryMs(atTwoMsk), Date.parse('2026-10-09T23:00:00.000Z'));
  assert.equal(CALENDAR_PERIOD_MINUTES, 3);
  assert.notEqual(CALENDAR_ALARM_NAME, CALENDAR_RESET_ALARM_NAME);
});

test('calendar does not report completion before today’s reward exists in the server feed', async () => {
  const { engine } = engineFor(createModel({ giftCalendar: [] }));
  const result = await engine.claimGiftCalendar(normalizeConfig());
  assert.equal(result.available, 0);
  assert.equal(result.confirmed, false);
});

test('uses an adaptive PvP backoff after the configured loss streak without disabling automation', async () => {
  const model = createModel();
  const storage = memoryStorage({ config: { enabled: true, autoPvp: true }, pvpLossStreak: 1 });
  const { engine } = engineFor(model, storage, { pvpResult: { result: { won: false, cooldown_seconds: 30 } } });
  const result = await engine.runPvp(normalizeConfig({ enabled: true, autoPvp: true, maxPvpLossStreak: 2, pvpBackoffMinutes: 7 }));
  const state = storage.value();
  assert.equal(state.pvpLossStreak, 2);
  assert.equal(state.config.autoPvp, true);
  assert.match(state.pauseReason, /7 мин.*2 поражений/);
  assert.ok(state.nextPvpAt - 1_700_000_000_000 >= 7 * 60_000);
  assert.equal(result.nextPvpAt, state.nextPvpAt);
});

test('uses the smallest potion that enables the best safe raid', async () => {
  const model = createModel({
    profile: { energy_current: 2, energy_max: 30 },
    squad: { slot_ids: [1, 2, 3, 4, 5], squad_power: 1200 },
    locations: [{ id: 7, order: 1, unlocked: true, cleared: true, boss_power: 1000, energy_cost: 10 }],
    potions: [
      { id: 1, quantity: 2, energy_restore: 20 },
      { id: 2, quantity: 2, energy_restore: 8 },
      { id: 3, quantity: 2, energy_restore: 10 }
    ]
  });
  const { engine } = engineFor(model);
  const result = await engine.usePotion(normalizeConfig({ autoPotions: true, raidMode: 'safe' }));
  assert.equal(result.id, 2);
  assert.equal(model.profile.energy_current, 10);
  assert.equal(model.potions[0].quantity, 2);
});

test('does not waste a potion when no safe raid target exists', async () => {
  const model = createModel({
    profile: { energy_current: 0, energy_max: 30 },
    squad: { slot_ids: [1, 2, 3, 4, 5], squad_power: 500 },
    locations: [{ id: 7, order: 1, unlocked: true, cleared: true, boss_power: 1000, energy_cost: 10 }],
    potions: [{ id: 1, quantity: 2, energy_restore: 20 }]
  });
  const { engine } = engineFor(model);
  const result = await engine.usePotion(normalizeConfig({ autoPotions: true, raidMode: 'safe' }));
  assert.equal(result.reason, 'no-safe-target');
  assert.equal(model.posts.some(item => item.method === 'POST'), false);
});

test('catacombs pauses safely when a mini-game requires user interaction', async () => {
  const model = createModel({
    catLevels: [{ level: 1, energy_cost: 1, awakening_energy_cost: 0, full_reroll_energy_cost: 0 }]
  });
  const attempt = { attempt_id: 44, subtype: 'sequence', level: 1, stars: 1 };
  const storage = memoryStorage();
  const { engine } = engineFor(model, storage, {
    catEnter() { model.catState.pending_mini_game = attempt; return { kind: 'mini_game_required', mini_game: attempt }; }
  });
  const result = await engine.runCatacombs(normalizeConfig({ maxCatacombRunsPerCycle: 2, catacombMiniGamePolicy: 'pause' }));
  assert.equal(result.completed, 0);
  assert.equal(storage.value().status, 'paused');
  assert.match(storage.value().pauseReason, /мини-игра sequence/);
  assert.equal(model.posts.filter(item => item.method === 'POST').length, 1);
});

test('read-only smoke snapshot performs no account-changing requests', async () => {
  const model = createModel();
  const { engine } = engineFor(model);
  const snapshot = await engine.smoke();
  assert.equal(snapshot.profile.energy, 30);
  assert.equal(model.posts.some(item => item.method === 'POST'), false);
});

test('worker restart clears an orphaned lease without dropping a pending action', async () => {
  const pendingAction = { id: 'raid:4:123', kind: 'raid', before: { energy: 20 } };
  const storage = memoryStorage({
    status: 'stopping',
    stopRequested: true,
    lease: { id: 'dead-worker', expiresAt: Date.now() + 60_000 },
    pendingAction
  });
  const { engine } = engineFor(createModel(), storage);
  await engine.recoverInterruptedWorker();
  const state = storage.value();
  assert.equal(state.lease, null);
  assert.equal(state.stopRequested, false);
  assert.equal(state.status, 'paused');
  assert.deepEqual(state.pendingAction, pendingAction);
});

test('Chrome bridge keeps the recovery alarm and an exact one-shot PvP alarm', async () => {
  const future = Date.now() + 5 * 60_000;
  const localValues = {
    'sailorm-murim-v2': initialState({
      config: { enabled: true, autoPvp: true, alarmPeriodMinutes: 3 },
      nextPvpAt: future
    })
  };
  const syncValues = {};
  const alarms = new Map();
  const event = () => ({ listeners: [], addListener(fn) { this.listeners.push(fn); } });
  const storageArea = values => ({
    async get(key) { return { [key]: structuredClone(values[key]) }; },
    async set(patch) { Object.assign(values, structuredClone(patch)); }
  });
  const chromeApi = {
    runtime: { id: 'test-extension', onMessage: event(), onInstalled: event(), onStartup: event() },
    storage: { local: storageArea(localValues), sync: storageArea(syncValues) },
    alarms: {
      create(name, options) { alarms.set(name, structuredClone(options)); },
      async clear(name) { return alarms.delete(name); },
      onAlarm: event()
    }
  };
  const api = installChromeBridge(chromeApi, { fetch: async () => { throw new Error('network must not be used'); } });
  await api.status();
  assert.deepEqual(alarms.get(ALARM_NAME), { periodInMinutes: 3 });
  assert.equal(alarms.get(PVP_ALARM_NAME).when, future);
  const now = Date.now();
  if (now < murimCalendarBoundaryForDay(murimCalendarDayKey(now))) {
    assert.equal(alarms.get(CALENDAR_RESET_ALARM_NAME).when, murimCalendarBoundaryForDay(murimCalendarDayKey(now)));
    assert.equal(alarms.has(CALENDAR_ALARM_NAME), false);
  } else {
    assert.deepEqual(alarms.get(CALENDAR_ALARM_NAME), { periodInMinutes: CALENDAR_PERIOD_MINUTES });
  }
});

test('strict 100 percent enhancement sends no POST when server chance is 95', async () => {
  const model = createModel({
    cards: [{ id: 91, rank: 'rank_f', is_awakened: true, is_broken: false, enhancement: 0, power: 100, next_enhance_chance: 95, next_enhance_cost: 5 }]
  });
  const { engine } = engineFor(model);
  const result = await engine.enhanceCard(91, { minChance: 100 });
  assert.equal(result.attempted, false);
  assert.equal(result.reason, 'chance-below-threshold');
  assert.equal(model.posts.some(item => item.method === 'POST'), false);
});

test('approved enhancement uses only enhance endpoint and verifies updated card', async () => {
  const model = createModel({
    cards: [{ id: 92, rank: 'rank_f', is_awakened: true, is_broken: false, enhancement: 0, power: 100, next_enhance_chance: 100, next_enhance_cost: 5 }]
  });
  const { engine, storage } = engineFor(model);
  const result = await engine.enhanceCard(92, { minChance: 100 });
  assert.equal(result.success, true);
  assert.equal(result.after.enhancement, 1);
  const mutations = model.posts.filter(item => item.method === 'POST');
  assert.deepEqual(mutations.map(item => item.path), ['enhance/']);
  assert.equal(mutations.some(item => /dust|delete/i.test(item.path)), false);
  assert.equal(storage.value().metrics.enhanceSuccesses, 1);
});
