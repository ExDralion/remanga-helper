(() => {
  'use strict';
  async function run(ctx) {
    const lab=await ctx.get('city/laboratory/');
    if(lab.current_operation&&!lab.current_operation.is_claimed)return;
    const recipe=globalThis.SailorCityModel.array(lab.recipes).find(r=>r.type===ctx.config.laboratoryRecipe);
    if(!recipe?.is_available){const why={not_enough_resource:'недостаточно материалов',workers_required:'нужны подходящие работники',artifact_required:'нужно выбрать артефакт',building_level_too_low:'нужен более высокий уровень здания'};await ctx.log(`Лаборатория: рецепт недоступен — ${why[recipe?.block_reason]||recipe?.block_reason||'нет рецепта'}.`);return;}
    // Рецепты с выбором карт/артефакта требуют явного выбора предметов в интерфейсе сайта.
    if(['forge_artifact','disassemble_artifact','recraft_ev_cards'].includes(recipe.type)){await ctx.log('Для этого рецепта сначала выберите расходуемые предметы на сайте.');return;}
    const snap=await ctx.refresh();
    if(globalThis.SailorCityModel.num(snap.balances?.balance)-recipe.silver_cost<ctx.config.silverReserve)return;
    await ctx.action({kind:'lab-start',path:'city/laboratory/operations/',body:{type:recipe.type,quantity:1},probe:{path:'city/laboratory/',kind:'lab-start',type:recipe.type,previousId:lab.current_operation?.id||null},label:`Лаборатория: запущено ${recipe.type}`});
  }
  async function selected(ctx,payload) {
    const type=String(payload.type||'');
    if(!['forge_artifact','disassemble_artifact','recraft_ev_cards'].includes(type))throw new Error('Неизвестный рецепт с выбором предмета.');
    const lab=await ctx.get('city/laboratory/');
    if(lab.current_operation&&!lab.current_operation.is_claimed)throw new Error('Сначала заберите или дождитесь текущей операции.');
    const recipe=globalThis.SailorCityModel.array(lab.recipes).find(r=>r.type===type);
    if(!recipe)throw new Error('Рецепт отсутствует в этом сезоне.');
    const snap=await ctx.refresh();
    if(globalThis.SailorCityModel.num(snap.balances?.balance)-recipe.silver_cost<ctx.config.silverReserve)throw new Error('Не хватает серебра с учётом резерва.');
    const body={type,quantity:1};
    if(type==='recraft_ev_cards') {
      const ids=[...new Set(String(payload.cards||'').split(/[\s,;]+/).map(Number).filter(id=>Number.isInteger(id)&&id>0))];
      const squad=new Set(globalThis.SailorCityModel.array(snap.squad?.slot_ids));
      if(!ids.length||ids.length>20||ids.some(id=>!globalThis.SailorCityModel.array(snap.cards).some(c=>c.id===id&&c.rank==='rank_ev'&&!c.is_locked&&c.assignment==='free'&&!squad.has(id))))throw new Error('Выберите только свободные карты EV из своего аккаунта, вне отряда.');
      body.inventory_card_ids=ids;
    }else {
      const id=Math.trunc(Number(payload.item));
      if(!Number.isInteger(id)||id<=0)throw new Error('Укажите ID своего артефакта.');
      body.artifact_item_id=id;
    }
    await ctx.action({kind:'lab-start',path:'city/laboratory/operations/',body,probe:{path:'city/laboratory/',kind:'lab-start',type,previousId:lab.current_operation?.id||null},label:`Запущен выбранный рецепт ${type}`});
  }
  globalThis.SailorCityFeatures.laboratory={run,selected};
})();
