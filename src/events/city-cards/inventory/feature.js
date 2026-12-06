(() => {
  'use strict';
  const {array,num,power}=globalThis.SailorCityModel;
  async function card(ctx,kind,id,extra={}) {
    const snap=await ctx.refresh();let owned=array(snap.cards).find(c=>String(c.id)===String(id));
    if(!owned)throw new Error('Карта не принадлежит текущему аккаунту.');
    owned={...owned,...await ctx.get(`/api/v2/inventory/cards/${Number(id)}/`)};
    if(owned.is_locked||!['free','squad','',null,undefined].includes(owned.assignment))throw new Error('Карта занята в другой активности.');
    const types={awaken:'/api/v2/inventory/cards/awaken/',enhance:'/api/v2/inventory/cards/enhance/',reroll:'/api/v2/inventory/cards/reroll/',potential:'/api/v2/inventory/cards/full-reroll/',rune:'city/runes/apply/'};
    if(!types[kind])throw new Error('Неизвестное действие карты.');
    if(kind==='enhance'&&num(owned.next_enhance_chance)<ctx.config.minEnhanceChance)throw new Error('Шанс заточки ниже настроенного минимума.');
    const body={inventory_card_id:Number(id)};
    if(kind==='rune') {if(!['basic','advanced'].includes(extra.rune_kind))throw new Error('Выберите вид руны.');body.rune_kind=extra.rune_kind;}
    return ctx.action({kind:'card',path:types[kind],body,ack:'card',probe:{path:`/api/v2/inventory/cards/${id}/`,kind:'card',before:{enhancement:owned.enhancement,potential:owned.potential,skill_star:owned.skill_star,is_awakened:owned.is_awakened,is_broken:owned.is_broken}},label:`Карта ${id}: ${kind}`});
  }
  async function run(ctx) {
    for(let i=0;i<ctx.config.maxEnhances&&!await ctx.stopped();i++) {
      const snap=await ctx.refresh();
      const reserve=globalThis.SailorCityFeatures.buildings.funds(snap).silver-ctx.config.silverReserve;
      const chosen=array(snap.cards).filter(c=>c.is_awakened&&!c.is_broken&&!c.is_locked&&['free','squad',null,undefined].includes(c.assignment)&&num(c.next_enhance_chance)>=ctx.config.minEnhanceChance&&num(c.next_enhance_cost)>0&&num(c.next_enhance_cost)<=reserve).sort((a,b)=>power(b)-power(a))[0];
      if(!chosen)break;
      const result=await card(ctx,'enhance',chosen.id);
      if(result?.success===false||result?.card?.is_broken)break;
    }
  }
  async function rune(ctx,payload) {
    const id=Math.trunc(Number(payload.id)),snap=await ctx.refresh();
    let owned=array(snap.cards).find(c=>c.id===id&&!c.is_locked&&c.is_awakened&&!c.is_broken);
    if(!owned)throw new Error('Для руны нужна доступная пробуждённая карта текущего аккаунта.');
    owned={...owned,...await ctx.get(`/api/v2/inventory/cards/${id}/`)};
    if(owned.is_locked||owned.is_broken||!owned.is_awakened||!['free','squad',null,undefined].includes(owned.assignment))throw new Error('Карта уже занята или недоступна для руны.');
    const kind=payload.rune_kind;
    if(!['basic','advanced'].includes(kind))throw new Error('Неизвестный вид руны.');
    const target=Math.min(5,Math.max(1,Math.trunc(Number(payload.target_star)||3)));
    const limit=Math.min(20,Math.max(1,Math.trunc(Number(payload.runes_limit)||1)));
    if(num(owned.skill_star)>=target){await ctx.log('Навык уже достиг выбранной звезды.');return;}
    await ctx.action({kind:'card',path:'city/runes/mass-reroll/',body:{inventory_card_id:id,rune_kind:kind,target_star:target,runes_limit:limit},ack:'card',probe:{path:`/api/v2/inventory/cards/${id}/`,kind:'card',before:{skill_star:owned.skill_star}},label:`Руны ${kind}: цель ${target}★, лимит ${limit}, карта ${id}`});
  }
  globalThis.SailorCityFeatures.inventory={run,card,rune};
})();
