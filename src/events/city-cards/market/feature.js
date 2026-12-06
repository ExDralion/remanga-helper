(() => {
  'use strict';
  const {array,num}=globalThis.SailorCityModel;
  async function run(ctx) {
    const lots=array(await ctx.get('city/market/lots/my/'));
    for(const lot of lots) {
      if(await ctx.stopped())break;
      if(lot.can_renew!==true&&lot.status!=='expired')continue;
      const snap=await ctx.refresh();
      const fee=num(lot.renew_cost??snap.marketRules?.renew_fee??snap.marketRules?.listing_fee,Infinity);
      if(!Number.isFinite(fee)||num(snap.balances?.balance)-fee<ctx.config.silverReserve)continue;
      await ctx.action({kind:'market-renew',path:`city/market/lots/${lot.id}/renew/`,probe:{path:`city/market/lots/${lot.id}/`,kind:'renewed',before:lot.expires_at},label:`Продлён лот ${lot.id}`});
    }
  }
  async function sell(ctx,id,price) {
    const snap=await ctx.refresh();
    const card=array(snap.cards).find(c=>String(c.id)===String(id));
    if(!card||card.is_locked||!['free',null,undefined].includes(card.assignment)||array(snap.squad?.slot_ids).includes(Number(id)))throw new Error('Для продажи нужна свободная карта вне отряда.');
    price=Math.floor(num(price));if(price<=0)throw new Error('Цена должна быть больше нуля.');
    return ctx.action({kind:'market-sell',path:'city/market/lots/',body:{item_type:'card',price,inventory_card_id:Number(id)},ack:'lot',probe:{path:'city/market/lots/my/',kind:'sale',cardId:Number(id),price},label:`Карта ${id} выставлена за ${price} серебра`});
  }
  globalThis.SailorCityFeatures.market={run,sell};
})();
