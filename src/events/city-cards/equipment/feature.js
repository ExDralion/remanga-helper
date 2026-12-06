(() => {
  'use strict';
  const {array,num,stamp}=globalThis.SailorCityModel;
  async function equip(ctx,payload) {
    const id=Math.trunc(num(payload.id)),item=Math.trunc(num(payload.item)),slot=String(payload.slot||'');
    if(item<=0)throw new Error('Укажите ID предмета из своего инвентаря.');
    if(payload.kind==='card') {
      if(!['attack','defense','soul'].includes(slot))throw new Error('Выберите слот артефакта.');
      const snap=await ctx.refresh();
      if(!array(snap.cards).some(c=>c.id===id&&!c.is_locked))throw new Error('Карта недоступна в текущем аккаунте.');
      await ctx.action({kind:'equip',method:'PUT',path:`city/cards/${id}/artifacts/${slot}/`,body:{artifact_item_id:item},probe:{path:`city/cards/${id}/artifacts/`,kind:'equipped',slot,item},label:`Артефакт ${item} установлен на карту ${id}: ${slot}`});
    }else if(payload.kind==='talisman') {
      if(id<1||id>8)throw new Error('Неизвестное здание.');
      const current=await ctx.get(`city/buildings/${id}/talisman/`);
      if(current.next_change_at&&stamp(current.next_change_at)>Date.now())throw new Error('Смена талисмана пока на кулдауне.');
      const artifact=array(await ctx.get('city/artifacts/')).find(a=>a.artifact_item_id===item&&a.kind==='talisman');
      if(!artifact)throw new Error('Этот предмет не является талисманом здания.');
      await ctx.action({kind:'talisman',method:'PUT',path:`city/buildings/${id}/talisman/`,body:{artifact_item_id:item},probe:{path:`city/buildings/${id}/talisman/`,kind:'talisman',code:artifact.code},label:`Талисман ${artifact.name} установлен в здание ${id}`});
    }else throw new Error('Неизвестное действие снаряжения.');
  }
  globalThis.SailorCityFeatures.equipment={equip};
})();
