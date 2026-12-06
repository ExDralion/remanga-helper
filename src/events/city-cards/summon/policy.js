(() => {
  'use strict';
  const list=x=>Array.isArray(x)?x:Array.isArray(x?.results)?x.results:[];
  const num=x=>Number.isFinite(Number(x))?Number(x):0;
  const ranks=['F','E','D','C','B','A','S','RE','EV'];
  const rank=card=>String(card?.rank||'').replace(/^rank_/i,'').toUpperCase();
  function dustPolicy(raw={}) {
    const matrix={};
    for(const r of ranks)for(let star=1;star<=5;star++)if(raw.matrix?.[r]?.[star]===true)(matrix[r]||={})[star]=true;
    return {enabled:raw.enabled===true,matrix};
  }
  function policies(raw={}){const out={};for(const id of Object.keys(raw||{}).slice(0,300))if(/^\d+$/.test(id)&&num(id)>0)out[id]=dustPolicy(raw[id]);return out;}
  function matches(card,policy){return !!policy?.matrix?.[rank(card)]?.[Math.trunc(num(card.potential))];}
  function catalog(groups,shop,owned,balance) {
    const all=new Map();
    const add=deck=>{if(deck?.id&&!all.has(Number(deck.id)))all.set(Number(deck.id),{id:Number(deck.id),name:deck.name||'#'+deck.id,cover:deck.cover?.high||deck.cover?.mid||'',description:deck.description||'',active:deck.is_active!==false,guarantor:deck.guarantor||null,owned:0,gifted:0,price:null,shopId:null,buyable:false});return all.get(Number(deck?.id));};
    for(const world of list(groups))for(const group of list(world.groups))if(group.banner_kind==='deck')for(const deck of list(group.banners))add(deck);
    for(const item of list(shop)){
      const b=add(item.awakened_deck);if(!b)continue;
      b.price=num(item.cost_event_points)>0?num(item.cost_event_points):null;b.shopId=Number(item.id);
      b.buyable=b.active&&b.price!==null&&!item.is_sold_out&&!item.is_expired&&!item.is_not_started;
    }
    for(const item of list(owned)){const b=add(item.awakened_deck);if(b&&!item.is_opened){b.owned++;if(item.deck_type==='free')b.gifted++;}}
    return {banners:[...all.values()].sort((a,b)=>Number(b.buyable)-Number(a.buyable)||a.id-b.id),balance:num(balance?.balance??balance),at:Date.now()};
  }
  function plan(banner,count,balance,reserve=0) {
    if(!banner?.active)throw Error('Эта колода сейчас недоступна для открытия.');
    const owned=Math.max(0,Math.trunc(num(banner.owned))),money=Math.max(0,num(balance)-Math.max(0,num(reserve)));
    const available=owned+(banner.buyable&&banner.price>0?Math.floor(money/banner.price):0);
    const requested=count==='all'?available:Number(count);
    if(!Number.isSafeInteger(requested)||requested<1)throw Error('Нет доступных открытий.');
    if(requested>available)throw Error(`Доступно ${available} открытий с учётом колод в инвентаре и серебра.`);
    return {count:requested,owned:Math.min(owned,requested),buy:Math.max(0,requested-owned),cost:Math.max(0,requested-owned)*num(banner.price),available};
  }
  function rates(weights){const entries=Object.entries(weights||{}).filter(([key,value])=>/^[1-5]$/.test(key)&&num(value)>=0),total=entries.reduce((sum,[,v])=>sum+num(v),0);return total>0?entries.map(([star,weight])=>({star:Number(star),percent:num(weight)/total*100})):[];}
  function card(row){const c=row.inventory_card||row;return {id:Number(c.id),cardId:Number(c.card_id||c.card?.id||0),rank:rank(c),image:c.cover?.high||c.cover?.mid||c.card?.cover?.high||'',name:String(c.character?.name||c.card?.character?.name||c.name||'').replace(/<[^>]*>/g,'').trim()||`Карта #${c.card_id||c.card?.id||c.id}`,power:num(c.final_power??c.power),potential:num(c.potential),skill_star:num(c.skill_star),dust_value:num(c.dust_value)};}
  const api={list,num,ranks,rank,dustPolicy,policies,matches,catalog,plan,rates,card};
  globalThis.SailorCitySummonModel=api;if(typeof module!=='undefined')module.exports=api;
})();
