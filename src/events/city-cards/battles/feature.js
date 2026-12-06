(() => {
  'use strict';
  const { array, num } = globalThis.SailorCityModel;
  const Base = globalThis.SailorMurimCore.MurimEngine;
  const Loading=globalThis.SailorCityLoading||(typeof require==='function'?require('../data-loading/loader.js'):null);
  class CityBattleEngine extends Base {
    chooseRaidTarget(locations,energy,config,squadPower=0){
      const chosen=super.chooseRaidTarget(locations,energy,config,squadPower);
      if(chosen){this.lastRaidBlock=null;return chosen;}
      const eligible=locations.filter(location=>this.raidAllowed(location,config,squadPower));
      const preferred=eligible.filter(location=>!location.cleared).sort((a,b)=>num(b.order)-num(a.order))[0]||eligible.filter(location=>location.cleared).sort((a,b)=>num(b.event_points_reward_repeat)/Math.max(1,num(b.energy_cost))-num(a.event_points_reward_repeat)/Math.max(1,num(a.energy_cost))||num(b.order)-num(a.order))[0];
      const next=locations.filter(location=>location.unlocked&&!location.cleared).sort((a,b)=>num(a.order)-num(b.order))[0];
      this.lastRaidBlock={reason:preferred?'energy':'safety',energy,required:preferred?num(preferred.energy_cost)+num(config.minEnergyReserve):0,target:preferred?.name||'',next:next?.name||'',bossPower:num(next?.boss_power),nextAllowed:next?this.raidAllowed(next,config,squadPower):false,forecast:next?.forecast||'',squadPower,mode:config.raidMode};
      return null;
    }
    async fetchCards() {
      for(let attempt=0;attempt<2;attempt++) {
        try {
          const first=await this.get('cards/',{count:100,page:1});
          const pages=[first],expected=first?.count==null?null:Number(first.count);
          if(expected!=null&&(!Number.isSafeInteger(expected)||expected<0||expected>10000))throw new Error('Сервер вернул некорректный размер инвентаря.');
          if(expected!=null&&first.next) {
            const total=Math.ceil(expected/100);
            await Loading.parallel(Array.from({length:Math.max(0,total-1)},(_,i)=>i+2),3,async page=>{pages[page-1]=await this.get('cards/',{count:100,page});});
          }else if(expected==null) {
            for(let page=2;pages.at(-1)?.next&&page<=100;page++)pages.push(await this.get('cards/',{count:100,page}));
          }
          const cards=[],seen=new Set();
          for(let index=0;index<pages.length;index++) {
            const payload=pages[index],rows=array(payload);
            const changed=()=>{const error=new Error('Инвентарь изменился во время загрузки. Повторяю проверку.');error.code='inventory_changed';return error;};
            if(expected!=null&&payload?.count!=null&&Number(payload.count)!==expected)throw changed();
            if(index<pages.length-1&&!payload?.next)throw changed();
            for(const card of rows) {
              if(!card?.id||seen.has(String(card.id)))throw changed();
              seen.add(String(card.id));cards.push(card);
            }
            if(!payload?.next) {
              if(expected!=null&&expected!==cards.length){const error=new Error('Сервер вернул неполный список карт.');error.code='inventory_changed';throw error;}
              return cards;
            }
            if(!rows.length)throw changed();
          }
          throw new Error('Инвентарь превышает предел одной проверки; частичный результат не используется.');
        }catch(error){if(error.code!=='inventory_changed'||attempt===1)throw error;}
      }
      throw new Error('Не удалось проверить весь инвентарь.');
    }
    async recoverPending() {
      const current=await this.readState(),pending=current.pendingAction;
      if(!pending)return {recovered:false};
      const checked=await this.reconcile(pending);
      if(checked.applied){await this.mutate(s=>{s.pendingAction=null;s.metrics.reconciledActions+=1;return s;});return {recovered:true,applied:true};}
      if(['gift-calendar','daily-claim'].includes(pending.kind)) {
        // These are unique reward claims, never purchases or repeatable battles.
        // reconcile() above has just checked the authoritative claimed list.
        await this.mutate(s=>{s.pendingAction=null;return s;});
        return {recovered:true,applied:false};
      }
      return {recovered:false,applied:false};
    }
    validSquadCards(cards) {
      return super.validSquadCards(cards.filter(card => !card.is_locked && !this.placementReserved?.has(String(card.id)) && (!card.assignment || ['free','squad'].includes(card.assignment))).map(card=>({...card,power:globalThis.SailorCityModel.power(card)})));
    }
    arrangeSquad(cards) { return super.arrangeSquad(this.validSquadCards(cards)); }
    pendingMiniGame(state) {
      const attempt = state?.active_attempt || super.pendingMiniGame(state);
      return attempt ? { ...attempt, attempt_id: attempt.attempt_id ?? attempt.id ?? state?.active_attempt_id } : null;
    }
    async reconcile(pending) {
      if(pending.kind==='catacomb-mini-game') {
        const [state,runs]=await Promise.all([this.get('catacombs/state/'),this.get('catacombs/runs/',{count:5,page:1})]);
        const attempt=this.pendingMiniGame(state),newest=array(runs)[0];
        const advanced=!!newest&&String(newest.id??newest.run_id)!==String(pending.before?.runId??'');
        return {applied:advanced&&String(attempt?.attempt_id??'')!==String(pending.meta?.attemptId),details:{attemptId:attempt?.attempt_id||null}};
      }
      return super.reconcile(pending);
    }
    catacombMaxStars(state, level) {
      const cleared = state?.cleared_stars || state?.stars_by_level || {};
      const own = num(cleared[level]);
      return level === 1 || num(cleared[level - 1]) >= 5 ? 5 : own;
    }
    chooseCatacomb(levels, state, profile, cfg) {
      if (state?.unlocked === false) return null;
      for (const item of [...levels].sort((a,b) => b.level-a.level)) {
        const cap = Math.min(cfg.catacombStars, this.catacombMaxStars(state,item.level));
        for (let stars=cap; stars>=1; stars--) {
          const cost = key => typeof item[key] === 'object' ? num(item[key]?.[stars]) : num(item[key]) * stars;
          if (num(profile.energy_current) >= cost('energy_cost') + cfg.minEnergyReserve && num(profile.awakening_energy) >= cost('awakening_energy_cost') && num(profile.full_reroll_energy) >= cost('full_reroll_energy_cost')) return { item, level:item.level, stars };
        }
      }
      return null;
    }
    async resolveMiniGame(attempt, policy, beforeRunId = null) {
      if (policy === 'pause') return super.resolveMiniGame(attempt,policy,beforeRunId);
      const id = attempt?.attempt_id ?? attempt?.id;
      if (!id) return { resolved:false };
      const outcome = policy === 'resolve-win' ? 'won' : 'lost';
      const result = await this.action({key:`city-mini:${id}`,kind:'catacomb-mini-game',path:`catacombs/mini-game/${encodeURIComponent(id)}/resolve/`,body:{outcome,proof:{}},before:{runId:beforeRunId},meta:{attemptId:id,outcome}});
      return { resolved:true,outcome,result };
    }
  }
  async function run(ctx, modes) {
    if(!['squad','potions','raids','catacombs','scrolls','pvp'].some(mode=>modes.has(mode)))return {};
    const cfg = ctx.config;
    const engine = ctx.battle;
    const state = await engine.readState();
    if (state.pendingAction) { await engine.recoverPending(); if ((await engine.readState()).pendingAction) throw new Error('Не подтверждено предыдущее боевое действие. Обновите серверный статус перед продолжением.'); }
    await engine.mutate(s => {s.stopRequested=false; return s;});
    const normalized = globalThis.SailorMurimCore.normalizeConfig({enabled:true, autoSquad:modes.has('squad'),autoDaily:cfg.collect,autoRaid:modes.has('raids'),autoPvp:modes.has('pvp'),autoCatacombs:modes.has('catacombs'),autoPotions:modes.has('potions'),autoScrolls:modes.has('scrolls'),raidMode:cfg.raidMode,maxRaidsPerCycle:cfg.maxRaids,maxCatacombRunsPerCycle:cfg.maxCatacombs,catacombStars:cfg.catacombStars,catacombMiniGamePolicy:cfg.skipMiniGames?'resolve-win':'pause',minEnergyReserve:cfg.energyReserve});
    const result = {};
    for (const [key,method] of [['squad','optimizeSquad'],['potions','usePotion'],['raids','runRaids'],['catacombs','runCatacombs'],['scrolls','useScrolls'],['pvp','runPvp']]) {
      if (!modes.has(key) || await ctx.stopped()) continue;
      if(key==='squad') {
        const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
        const snap=A.assertReady(ctx.squadSnapshot||await (ctx.placements?ctx.placements(A.required):ctx.refresh(true)));
        const current=new Set(array(snap.squad.slot_ids).map(String));
        engine.placementReserved=new Set([...A.reserved(snap)].filter(id=>!current.has(id)));
        try{
          if(!engine.validSquadCards(snap.cards).length)throw new Error('Нет доступных пробуждённых карт с навыком для подбора отряда.');
          result[key]=await engine[method](normalized,snap.cards);
        }finally{engine.placementReserved=null;}
      } else result[key] = await engine[method](normalized);
      if(key==='raids'&&!result[key].won&&!result[key].lost&&engine.lastRaidBlock){
        const details=engine.lastRaidBlock,signature=JSON.stringify(details),saved=await ctx.patch(s=>s);
        if(saved.libraryDiagnostic?.signature!==signature){
          await ctx.patch({libraryDiagnostic:{...details,signature,at:Date.now()}});
          const energy=details.reason==='energy'?`ожидаю энергию — ${details.energy} / ${details.required} для «${details.target}».`:'нет доступных боёв, подходящих под выбранный режим.';
          const safety=details.next&&details.mode==='safe'&&!details.nextAllowed?` Следующая непройденная локация «${details.next}»: сила отряда ${details.squadPower}, босса ${details.bossPower}; для безопасного режима нужна сила от ${Math.ceil(details.bossPower*1.2)}.`:'';
          await ctx.log(`Библиотека миров: ${energy}${safety}`);
        }
      }else{
        if(key==='raids')await ctx.patch({libraryDiagnostic:null});
        await ctx.log(`${key==='raids'?'Библиотека миров':'Бои · '+key}: ${JSON.stringify(result[key])}`);
      }
    }
    return result;
  }
  globalThis.SailorCityFeatures.battles = { CityBattleEngine, run };
  if (typeof module !== 'undefined') module.exports = { CityBattleEngine, run };
})();
