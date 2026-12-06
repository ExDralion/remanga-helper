(() => {
  'use strict';
  const array = value => Array.isArray(value) ? value : (Array.isArray(value?.results) ? value.results : []);
  const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const clock=globalThis.SailorCityClock||(typeof require==='function'?require('./clock/clock.js'):null);
  if(!clock)throw new Error('City Cards clock did not load');
  const stamp=clock.stamp;
  const defaults = Object.freeze({
    enabled: false, collect: true, reading: false, squad: true, raids: false, pvp: false, catacombs: false,
    skipMiniGames: true, potions: false, scrolls: false, workers: false, upgrades: false, dust: false,
    expeditions: false, queueExpeditions: false, laboratory: false, enhance: false, renewLots: false, summon:false,
    energyReserve: 0, silverReserve: 100, maxRaids: 10, catacombStars: 1, raidMode: 'safe',
    maxCatacombs: 3, maxReads: 10, minEnhanceChance: 95, maxEnhances: 3,
    expeditionHours: 1, expeditionCards: 3, minExpeditionChance: 90, expeditionLocation: '',
    laboratoryRecipe: 'forge_basic_rune', maxUpgradeLevel: 2, maxActions: 30, summonBanner:6,maxSummonsPerDay:1,summonMaxPrice:50,
    archiveAuto:true,archiveIntervalHours:1,archiveOnFull:true,calendarAuto:true,automationIntervalMinutes:3,summonBatch:1,summonDustPolicies:{},automationCollapsed:[]
  });
  function config(raw = {}) {
    const value = { ...defaults };
    for (const key of Object.keys(defaults)) if (raw[key] !== undefined) value[key] = raw[key];
    for (const key of Object.keys(defaults)) if (typeof defaults[key] === 'boolean') value[key] = raw[key] === true || (raw[key] === undefined && defaults[key]);
    for (const [key, min, max] of [['energyReserve',0,10000],['silverReserve',0,1e9],['maxRaids',1,30],['catacombStars',1,5],['maxCatacombs',1,10],['maxReads',1,20],['minEnhanceChance',1,100],['maxEnhances',1,10],['expeditionHours',1,24],['expeditionCards',1,5],['minExpeditionChance',1,100],['maxUpgradeLevel',1,5],['maxActions',1,60],['summonBanner',1,100000],['maxSummonsPerDay',1,100],['summonMaxPrice',1,100000]]) value[key] = Math.min(max, Math.max(min, num(value[key], defaults[key])));
    value.raidMode = value.raidMode === 'max' ? 'max' : 'safe';
    value.expeditionLocation = String(value.expeditionLocation || '').slice(0,60);
    value.laboratoryRecipe = String(value.laboratoryRecipe || defaults.laboratoryRecipe).slice(0,80);
    if(raw.archiveAuto===undefined)value.archiveAuto=value.collect;
    if(raw.calendarAuto===undefined)value.calendarAuto=value.collect;
    value.archiveIntervalHours=Math.round(Math.min(24,Math.max(.25,num(value.archiveIntervalHours,1)))*4)/4;
    value.automationIntervalMinutes=Math.trunc(Math.min(60,Math.max(1,num(value.automationIntervalMinutes,3))));
    value.summonBatch=Math.trunc(Math.min(10,Math.max(1,num(value.summonBatch,1))));
    value.summonDustPolicies=(globalThis.SailorCitySummonModel||(typeof require==='function'?require('./summon/policy.js'):null)).policies(raw.summonDustPolicies);
    value.automationCollapsed=[...new Set(array(raw.automationCollapsed).filter(id=>['calendar','archive','buildings','expeditions','battles','rewards','summon'].includes(id)))];
    return value;
  }
  const free = card => card?.is_awakened && !card.is_broken && !card.is_locked && (!card.assignment || card.assignment === 'free');
  const power = card => num(card?.final_power ?? card?.power);
  const day = now => new Date(now + 3 * 3600000).toISOString().slice(0,10);
  const boundary = now => { const key = day(now); const at = Date.parse(`${key}T02:00:00Z`) - 3 * 3600000; return at > now ? at : at + 86400000; };
  const stateKey = id => `sailorm-city-cards:${id}`;
  const exported = { array, num, stamp, defaults, config, free, power, day, boundary, stateKey };
  globalThis.SailorCityModel = exported;
  globalThis.SailorCityFeatures ||= {};
  if (typeof module !== 'undefined') module.exports = exported;
})();
