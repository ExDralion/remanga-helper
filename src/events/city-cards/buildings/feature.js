(() => {
  'use strict';
  const {array,num,free,power}=globalThis.SailorCityModel;
  const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
  function availableCards(snap) {
    return A.availableCards(snap);
  }
  function funds(snap) {
    const values={silver:num(snap.balances?.balance),event_points:num(snap.balances?.balance),dust:num(snap.inventoryDust?.dust??snap.inventoryDust?.balance??snap.city?.dust?.balance),reroll_dust:num(snap.profile?.reroll_dust)};
    for(const s of array(snap.shards)) {values[s.kind]=num(s.quantity);values['shard_'+s.kind]=num(s.quantity);}
    return values;
  }
  async function run(ctx,modes) {
    if(!['workers','upgrades','dust'].some(mode=>modes.has(mode)))return;
    const fresh=async()=>A.assertReady(await (ctx.placements?ctx.placements(A.required):ctx.refresh(true)));
    let snap=modes.has('workers')?await fresh():await ctx.refresh();
    if(modes.has('workers')) {
      let changed=0;
      for(const [type,source] of [[6,'archive'],[8,'laboratory']]) {
        if(source==='laboratory'&&snap.laboratory.current_operation&&!snap.laboratory.current_operation.is_claimed){await ctx.log('Лаборатория: работники сохранены до завершения текущей операции.');continue;}
        const positions=A.slots(snap,source).filter(s=>s.state==='available').sort((a,b)=>num(source==='archive'?a.hourly_yield:a.bonus_pp)-num(source==='archive'?b.hourly_yield:b.bonus_pp)).map(s=>s.position);
        for(const position of positions) {
          if(await ctx.stopped())return;
          const slot=A.slots(snap,source).find(s=>String(s.position)===String(position)&&s.state==='available');
          if(!slot)continue;
          const chosen=A.chooseWorker(snap,source,slot,ctx.config);
          if(!chosen)continue;
          const {card,before,after}=chosen,label=source==='archive'?'Архив':'Лаборатория',unit=source==='archive'?' / ч':' п.п.';
          await ctx.action({kind:'worker',path:`city/buildings/${type}/slots/${slot.position}/`,method:'PUT',body:{inventory_card_id:card.id},probe:{path:`city/${source}/`,kind:'worker',position:slot.position,cardId:card.id},label:`${label}: карта #${card.id}, место ${slot.position} · ${before?before.at(-1):0} → ${after.at(-1)}${unit}`});
          changed++;snap=await fresh();
        }
      }
      await ctx.log(changed?`Подбор работников завершён: улучшено мест — ${changed}.`:'Работники проверены: доступные места уже заняты не хуже свободных карт либо подходящих свободных карт нет.');
    }
    if(modes.has('upgrades')) {
      for(const old of array(snap.city?.buildings).sort((a,b)=>a.building_type-b.building_type)) {
        if(await ctx.stopped())break;
        snap=await ctx.refresh();
        const b=array(snap.city?.buildings).find(x=>x.building_type===old.building_type),next=b?.next_level;
        if(!b?.is_unlocked||!next||num(next.level)>ctx.config.maxUpgradeLevel||b.is_showcase)continue;
        const balance=funds(snap);
        if(!array(next.costs).every(cost=>num(cost.amount)+(cost.currency==='silver'||cost.currency==='event_points'?ctx.config.silverReserve:0)<=num(balance[cost.currency])))continue;
        await ctx.action({kind:'upgrade',path:`city/buildings/${b.building_type}/upgrade/`,probe:{path:'city/',kind:'building',type:b.building_type,level:next.level},label:`Здание ${b.building_type} улучшено до ${next.level}`});
      }
    }
    if(modes.has('dust')) {
      snap=await ctx.refresh();
      const pool=snap.city?.dust, amount=Math.floor(Math.min(num(pool?.storage_cap)-num(pool?.stored),funds(snap).dust));
      if(amount>0)await ctx.action({kind:'dust',path:'city/dust/load/',body:{amount},probe:{path:'city/',kind:'dust',before:num(pool.stored)},label:`Загружена пыль: ${amount}`});
    }
  }
  globalThis.SailorCityFeatures.buildings={run,availableCards,funds};
})();
