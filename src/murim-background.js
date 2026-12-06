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
