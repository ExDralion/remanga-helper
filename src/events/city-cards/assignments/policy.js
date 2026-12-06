(() => {
  'use strict';
  const M=globalThis.SailorCityModel||(typeof require==='function'?require('../model.js'):null);
  const {array,num,free,power}=M;
  const rank=c=>String(c?.rank||'').replace(/^rank_/i,'').toUpperCase();
  const cardId=slot=>Number(slot?.inventory_card_id??slot?.card?.id)||0;
  const slots=(snap,source)=>array(snap?.[source]?.slots||snap?.[source]?.workers);
  const required=['cards','squad','archive','laboratory','expeditions'];
  function assertReady(snap,fields=required) {
    const failed=fields.filter(key=>snap?.errors?.[key]||snap?.[key]==null);
    if(failed.length)throw Error('Подбор карт приостановлен: не обновлены '+failed.join(', ')+'. Повторите загрузку данных.');
    if(!Array.isArray(snap.cards)||!Array.isArray(snap.squad?.slot_ids))throw Error('Подбор карт приостановлен: неизвестный формат инвентаря или отряда.');
    if(!Array.isArray(snap.archive?.slots)||!Array.isArray(snap.laboratory?.workers||snap.laboratory?.slots)||!Array.isArray(snap.expeditions?.slots))throw Error('Подбор карт приостановлен: неизвестный формат рабочих мест или экспедиций.');
    return snap;
  }
  function reserved(snap) {
    const ids=new Set(array(snap.squad?.slot_ids).map(String));
    for(const source of ['archive','laboratory'])for(const slot of slots(snap,source))if(cardId(slot))ids.add(String(cardId(slot)));
    for(const slot of slots(snap,'expeditions'))for(const id of array(slot.run?.inventory_card_ids))ids.add(String(id));
    return ids;
  }
  function availableCards(snap) {
    const used=reserved(snap),seen=new Set();
    return array(snap.cards).filter(c=>{
      if(!Number.isSafeInteger(Number(c.id))||Number(c.id)<=0||seen.has(String(c.id))||!free(c)||used.has(String(c.id)))return false;
      seen.add(String(c.id));return true;
    });
  }
  function archiveYield(card,level=1) {
    if(num(card?.archive_yield)>0)return num(card.archive_yield);
    const weight={F:1,E:1.4,D:1.8,C:2.2,B:2.6,A:3,S:3.4}[rank(card)]||0;
    const enhancement=num(card?.enhancement),mult=enhancement>=36?2:enhancement>=29?1.8:enhancement>=22?1.6:enhancement>=15?1.4:enhancement>=8?1.2:1;
    return Math.round(5*weight*num(card?.potential)*mult*(level>=5?1.25:level>=3?1.1:1));
  }
  const labBonus=card=>({F:2,E:3,D:4,C:5,B:6,A:7,S:8}[rank(card)]||0);
  const advanced=card=>rank(card)==='S'&&card.is_awakened&&num(card.potential)>=3&&num(card.enhancement)>=5;
  function score(card,source,snap,config={},slot=null) {
    if(source==='archive')return [slot&&cardId(slot)===Number(card.id)?num(slot.hourly_yield,archiveYield(card,snap.archive?.level)):archiveYield(card,snap.archive?.level)];
    return [config.laboratoryRecipe==='forge_advanced_rune'?Number(advanced(card)):0,slot&&cardId(slot)===Number(card.id)?num(slot.bonus_pp,labBonus(card)):labBonus(card)];
  }
  function compare(a,b){for(let i=0;i<Math.max(a.length,b.length);i++){const d=num(a[i])-num(b[i]);if(d)return d;}return 0;}
  function chooseWorker(snap,source,slot,config={}) {
    const currentId=cardId(slot),current=array(snap.cards).find(c=>Number(c.id)===currentId)||slot.card;
    if(current?.is_locked)return null;
    const candidates=availableCards(snap).filter(c=>source==='archive'?archiveYield(c,snap.archive?.level)>0:labBonus(c)>0);
    candidates.sort((a,b)=>compare(score(b,source,snap,config),score(a,source,snap,config))||power(a)-power(b)||Number(a.id)-Number(b.id));
    const best=candidates[0];
    if(!best)return null;
    if(currentId&&(!current||compare(score(best,source,snap,config),score(current,source,snap,config,slot))<=0))return null;
    return {card:best,before:current?score(current,source,snap,config,slot):null,after:score(best,source,snap,config)};
  }
  const exported={required,rank,cardId,slots,assertReady,reserved,availableCards,archiveYield,labBonus,advanced,score,compare,chooseWorker};
  globalThis.SailorCityAssignments=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();
