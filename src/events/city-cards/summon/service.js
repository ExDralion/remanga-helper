(() => {
  'use strict';
  const {array,num,day}=globalThis.SailorCityModel;
  const P=globalThis.SailorCitySummonModel||(typeof require==='function'?require('./policy.js'):null);
  const ownedPath=owner=>`/api/v2/inventory/decks/awakened/?user_id=${owner}&is_opened=false&count=50`;
  async function pages(ctx,path,query={}){
    const out=[],seen=new Set();
    for(let page=1;page<=1000;page++){
      const data=await ctx.get(path,{...query,page}),rows=array(data);
      if(!Array.isArray(data)&&!Array.isArray(data?.results))throw Error('Неизвестный формат списка колод.');
      for(const row of rows){if(!row.id||seen.has(String(row.id)))throw Error('Список колод изменился во время загрузки. Повторите проверку.');seen.add(String(row.id));out.push(row);}
      if(!data.next)return out;
      if(!rows.length)throw Error('Сервер вернул неполный список колод.');
    }
    throw Error('Список колод не загружен полностью.');
  }
  const owned=ctx=>pages(ctx,'/api/v2/inventory/decks/awakened/',{user_id:ctx.owner,is_opened:false,count:50});
  const stock=(items,id)=>items.filter(x=>Number(x.awakened_deck?.id)===Number(id)&&!x.is_opened).length;
  async function catalog(ctx){
    await ctx.assertOwner?.();
    const [groups,shop,items,balance]=await Promise.all([ctx.get('city/summon/'),pages(ctx,'/api/v2/shop/decks/awakened/',{is_event:true,count:20}),owned(ctx),ctx.get('eventpoint-balance/')]);
    await ctx.assertOwner?.();return {...P.catalog(groups,shop,items,balance),owner:ctx.owner};
  }
  async function details(ctx,id){
    id=Math.trunc(Number(id));if(!(id>0))throw Error('Выберите колоду.');
    const deck=await ctx.get(`/api/v2/shop/decks/awakened/${id}/`);
    await ctx.assertOwner?.();
    if(Number(deck?.id)!==id)throw Error('Сервер вернул другую колоду.');
    return {...deck,fetchedAt:Date.now(),rates:P.rates(deck.guarantor?.potential_weights),skillRates:P.rates(deck.guarantor?.skill_star_weights)};
  }
  async function dust(ctx,receipt,policy){
    const selected=receipt.cards.filter(c=>!receipt.dustedIds.includes(c.id)&&P.matches(c,policy));
    if(!selected.length)return receipt;
    const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
    const [squad,archive,laboratory,expeditions]=await Promise.all(['card-battle/squad/','city/archive/','city/laboratory/','city/expeditions/'].map(path=>ctx.get(path)));
    const used=A.reserved(A.assertReady({cards:[],squad,archive,laboratory,expeditions}));
    for(let index=0;index<selected.length;index+=10){
      if(await ctx.stopped())break;
      const safe=[];
      for(const drop of selected.slice(index,index+10)){
        if(used.has(String(drop.id)))continue;
        const fresh=await ctx.get(`/api/v2/inventory/cards/${drop.id}/`);
        if(Number(fresh.id)!==drop.id||fresh.is_locked||fresh.is_broken||fresh.is_favorite||!['free','',null,undefined].includes(fresh.assignment)||!P.matches(fresh,policy))continue;
        safe.push(fresh);
      }
      if(!safe.length)continue;
      const ids=safe.map(c=>Number(c.id)),profile=await ctx.get('card-battle/profile/');
      const result=await ctx.action({kind:'summon-dust',path:'/api/v2/inventory/cards/dust/',body:{inventory_card_ids:ids},ack:'summon-dust',probe:{path:'card-battle/profile/',kind:'summon-dust',ids,before:num(profile.reroll_dust),gain:safe.reduce((s,c)=>s+num(c.dust_value),0)},label:`Призыв: распылено новых карт — ${ids.length}`});
      receipt.dustedIds.push(...result.dusted_ids.map(Number));receipt.dustGained+=num(result.dust_gained);
      await ctx.patch({summonReceipt:{...receipt}});
    }
    return receipt;
  }
  async function open(ctx,payload={},automatic=false){
    const id=Math.trunc(Number(payload.id||ctx.config.summonBanner)),state=await ctx.patch(s=>s),data=await catalog(ctx),banner=data.banners.find(b=>b.id===id);
    const used=state.summonDay===day(Date.now())?num(state.summonCount):0;
    const requested=automatic?Math.min(num(ctx.config.summonBatch)||1,ctx.config.maxSummonsPerDay-used):payload.count;
    if(automatic&&requested<=0){await ctx.log('Дневной предел автоматических призывов достигнут.');return null;}
    const plan=P.plan(banner,requested,data.balance,automatic?ctx.config.silverReserve:0);
    const maxPrice=automatic?ctx.config.summonMaxPrice:Number(payload.maxPrice??banner.price);
    if(plan.buy&&(!banner.buyable||banner.price>maxPrice))throw Error('Цена колоды изменилась или превышает установленный предел. Обновите данные.');
    const receipt={id:`${ctx.owner}:${Date.now()}`,workerSession:ctx.sessionId||'',owner:ctx.owner,bannerId:id,bannerName:banner.name,requested:plan.count,done:0,bought:0,cost:0,cards:[],dustedIds:[],dustGained:0,phase:'opening',startedAt:Date.now()};
    const policy=P.dustPolicy(ctx.config.summonDustPolicies?.[id]);
    await ctx.patch(s=>({...s,summonReceipt:receipt,summonReceipts:s.summonReceipt?[s.summonReceipt,...(s.summonReceipts||[]).filter(r=>r.id!==s.summonReceipt.id)].slice(0,5):s.summonReceipts||[]}));
    try{
      while(receipt.done<plan.count&&!await ctx.stopped()){
        const count=Math.min(10,plan.count-receipt.done),items=await owned(ctx),have=stock(items,id),buy=Math.max(0,count-have);
        if(buy){
          const shop=await pages(ctx,'/api/v2/shop/decks/awakened/',{is_event:true,count:20}),item=shop.find(x=>Number(x.awakened_deck?.id)===id),balance=await ctx.get('eventpoint-balance/');
          if(!item||item.is_sold_out||item.is_expired||item.is_not_started||!item.awakened_deck?.is_active||num(item.cost_event_points)<=0||num(item.cost_event_points)>maxPrice)throw Error('Колода больше не продаётся по выбранной цене.');
          const cost=buy*num(item.cost_event_points);
          if(receipt.cost+cost>plan.cost||num(balance.balance)-cost<(automatic?ctx.config.silverReserve:0))throw Error('Баланс или количество колод изменились. Открытие остановлено; уже полученные карты сохранены.');
          await ctx.action({kind:'summon-buy',path:`/api/v2/shop/buy/${item.id}/`,body:{count:buy,currency:'event_points'},probe:{path:ownedPath(ctx.owner),kind:'summon-stock',owner:ctx.owner,bannerId:id,target:have+buy,direction:'more'},label:`Куплено призывов «${banner.name}»: ${buy} · ${cost} серебра`});
          receipt.cost+=cost;receipt.bought+=buy;await ctx.patch({summonReceipt:{...receipt}});
        }
        const current=stock(await owned(ctx),id);
        if(current<count)throw Error('Недостаточно колод после покупки. Проверьте инвентарь.');
        if(automatic)await ctx.patch({summonDay:day(Date.now()),summonCount:used+receipt.done+count});
        const result=await ctx.action({kind:'summon-open',path:`/api/v2/inventory/decks/awakened/${id}/open/`,body:{count},ack:'cards',expectedCount:count,probe:{path:ownedPath(ctx.owner),kind:'summon-stock',owner:ctx.owner,bannerId:id,target:current-count,direction:'less'},label:`Призыв «${banner.name}»: ${count} карт`});
        const drops=result.map(P.card);if(drops.some(c=>!c.id))throw Error('Ответ открытия не содержит ID полученных карт.');
        receipt.cards.push(...drops);receipt.done+=drops.length;
        await ctx.patch({summonReceipt:{...receipt}});
        if(policy.enabled){
          receipt.dustPhase='running';await ctx.patch({summonReceipt:{...receipt}});
          try{await dust(ctx,receipt,policy);receipt.dustPhase='complete';}
          catch(error){receipt.dustPhase='error';receipt.dustError=String(error.message||error);await ctx.log('Карты получены; распыление не выполнено: '+receipt.dustError,'warn');break;}
        }
      }
      receipt.phase=receipt.done===plan.count?'complete':'stopped';receipt.finishedAt=Date.now();
      await ctx.patch(s=>({...s,summonReceipt:receipt,summonReceipts:[receipt,...(s.summonReceipts||[]).filter(r=>r.id!==receipt.id)].slice(0,5)}));
      await publish(ctx,receipt.bannerId);return receipt;
    }catch(error){receipt.phase='error';receipt.error=String(error.message||error);await ctx.patch({summonReceipt:receipt});throw error;}
  }
  async function run(ctx){
    const s=await ctx.patch(s=>s),receipt=s.summonReceipt;
    if(receipt?.phase==='interrupted'||(['opening','dusting'].includes(receipt?.phase)&&receipt.workerSession&&receipt.workerSession!==ctx.sessionId)){
      if(receipt.phase!=='interrupted')await ctx.patch({summonReceipt:{...receipt,phase:'interrupted'}});
      await ctx.log('Автопризыв приостановлен: проверьте результат прерванного открытия.');return null;
    }
    return open(ctx,{id:ctx.config.summonBanner},true);
  }
  async function publish(ctx,id){
    try{
      const data=await catalog(ctx),detail=id?await details(ctx,id):null;
      await ctx.patch(s=>({...s,summonDetails:detail?{...s.summonDetails,[id]:detail}:s.summonDetails,snapshot:{...s.snapshot,summonCatalog:data,balances:{...s.snapshot?.balances,balance:data.balance},sectionsAt:{...s.snapshot?.sectionsAt,summonCatalog:Date.now(),balances:Date.now()}}}));
    }catch(error){await ctx.log('Карты получены; данные призыва пока не обновлены: '+error.message,'warn');}
  }
  globalThis.SailorCityFeatures.summon={run,open,dust,catalog,details,owned,stock,ownedPath,pages,publish};
})();
