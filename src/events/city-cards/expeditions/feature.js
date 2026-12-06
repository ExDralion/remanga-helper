(() => {
  'use strict';
  const {array,num,power}=globalThis.SailorCityModel;
  const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
  async function report(ctx,details,message){
    if(!ctx.patch){await ctx.log(message);return;}
    const key=JSON.stringify(details),saved=await ctx.patch(s=>s);
    if(saved.expeditionDiagnostic?.key===key)return;
    await ctx.patch({expeditionDiagnostic:{...details,key,at:Date.now()}});await ctx.log(message);
  }
  async function run(ctx) {
    const fresh=async()=>A.assertReady(await (ctx.placements?ctx.placements([...A.required,'expeditionLocations','city']):ctx.refresh(true)),[...A.required,'expeditionLocations','city']);
    let snap=await fresh();
    if(snap.expeditions?.is_unlocked===false||snap.expeditions?.stop_reason){await report(ctx,{reason:'locked',detail:snap.expeditions.stop_reason||snap.expeditions.unlock_requirement||'Центр экспедиций закрыт'},`Экспедиции недоступны: ${snap.expeditions.stop_reason||snap.expeditions.unlock_requirement||'откройте Центр экспедиций'}.`);return;}
    const locations=array(snap.expeditionLocations).filter(l=>l.is_unlocked&&(!ctx.config.expeditionLocation||l.code===ctx.config.expeditionLocation)).sort((a,b)=>b.tier-a.tier);
    if(!locations.length){await report(ctx,{reason:'locations',selected:ctx.config.expeditionLocation},'Экспедиции: выбранная локация недоступна. Выберите открытую локацию или автоматический подбор.');return;}
    for(const original of array(snap.expeditions?.slots).filter(s=>s.is_unlocked)) {
      if(await ctx.stopped())break;
      snap=await fresh();
      const slot=array(snap.expeditions?.slots).find(s=>s.position===original.position);
      if(slot?.run) {
        if(ctx.config.queueExpeditions&&slot.run.phase!=='arrived'&&array(slot.queue).length<num(slot.queue_capacity)) {
          const location=locations.find(l=>l.code===slot.run.location_code);
          if(location)await ctx.action({kind:'exp-queue',method:'PUT',path:`city/expeditions/${slot.position}/queue/`,body:{location_code:location.code,hours:Math.min(ctx.config.expeditionHours,location.max_hours||24)},probe:{path:'city/expeditions/',kind:'queue',position:slot.position,before:array(slot.queue).length},label:`Добавлена очередь экспедиции ${slot.position}`});
        }
        continue;
      }
      const cards=A.availableCards(snap).sort((a,b)=>power(b)-power(a)||Number(a.id)-Number(b.id)).slice(0,ctx.config.expeditionCards);
      if(!cards.length){await report(ctx,{reason:'cards',position:slot.position},'Экспедиция: нет свободных карт вне отряда и рабочих мест.');continue;}
      let sent=false,bestChance=-1,bestLocation='',minimumDust=Infinity,hadChance=false;
      for(const location of locations) {
        const body={position:slot.position,location_code:location.code,hours:Math.min(ctx.config.expeditionHours,location.max_hours||24),inventory_card_ids:cards.map(c=>c.id)};
        const preview=await ctx.get('city/expeditions/preview/',{location_code:body.location_code,hours:body.hours,inventory_card_ids:body.inventory_card_ids});
        if(!Number.isFinite(Number(preview?.success_chance_pct))||preview.success_chance_pct==null||!Number.isFinite(Number(preview?.dust_per_hour))||preview.dust_per_hour==null)throw Error('Экспедиция: сервер не вернул шанс или расход пыли. Отправка остановлена до повторной проверки.');
        const chance=num(preview.success_chance_pct),dust=num(preview.dust_per_hour)*body.hours;
        if(chance>bestChance){bestChance=chance;bestLocation=location.name;}
        if(chance<ctx.config.minExpeditionChance)continue;
        hadChance=true;minimumDust=Math.min(minimumDust,dust);
        if(num(snap.city?.dust?.stored)<dust)continue;
        await ctx.action({kind:'exp-send',path:'city/expeditions/send/',body,probe:{path:'city/expeditions/',kind:'exp-run',position:slot.position,code:location.code,ids:body.inventory_card_ids},label:`Отправлена экспедиция ${slot.position}: ${location.name}, ${body.hours} ч · шанс ${preview.success_chance_pct}% · карты ${body.inventory_card_ids.join(', ')}`});
        sent=true;
        if(ctx.patch)await ctx.patch({expeditionDiagnostic:null});
        break;
      }
      if(!sent){
        const details={reason:hadChance?'dust':'chance',position:slot.position,bestChance,requiredChance:ctx.config.minExpeditionChance,cards:cards.length,power:cards.reduce((sum,c)=>sum+power(c),0),hours:ctx.config.expeditionHours};
        if(hadChance){details.requiredDust=minimumDust;details.storedDust=num(snap.city?.dust?.stored);}
        await report(ctx,details,hadChance?`Экспедиция ${slot.position} не отправлена: загружено ${details.storedDust} пыли, требуется минимум ${minimumDust} на выбранный поход.`:`Экспедиция ${slot.position} не отправлена: лучший серверный шанс ${bestChance}% («${bestLocation}»), в настройках минимум ${ctx.config.minExpeditionChance}%. Свободных карт в отряде: ${cards.length}, сила ${details.power}.`);
      }
    }
  }
  async function control(ctx,payload) {
    const position=Math.trunc(Number(payload.position));
    const state=await ctx.get('city/expeditions/'),slot=array(state.slots).find(s=>s.position===position&&s.is_unlocked);
    if(!slot)throw new Error('Этот слот экспедиции недоступен.');
    if(payload.kind==='recall') {
      if(!slot.run||slot.run.phase!=='scouting'){await ctx.log('Отряд уже возвращается или находится дома.');return;}
      await ctx.action({kind:'exp-recall',path:`city/expeditions/${position}/recall/`,probe:{path:'city/expeditions/',kind:'exp-recalled',position,start:slot.run.started_at},label:`Экспедиция ${position} отозвана`});
    }else if(payload.kind==='unqueue') {
      if(!array(slot.queue).length)return;
      await ctx.action({kind:'exp-unqueue',method:'DELETE',path:`city/expeditions/${position}/queue/`,probe:{path:'city/expeditions/',kind:'queue-less',position,before:array(slot.queue).length},label:`Убрана последняя очередь экспедиции ${position}`});
    }else throw new Error('Неизвестное действие экспедиции.');
  }
  globalThis.SailorCityFeatures.expeditions={run,control};
})();
