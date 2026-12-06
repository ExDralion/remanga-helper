(() => {
  'use strict';
  const M=globalThis.SailorCityModel;
  const todayBoundary=now=>Date.parse(`${M.day(now)}T02:00:00Z`)-3*3600000;
  function nextCheck(state,now=Date.now()){
    if(!state.config?.calendarAuto)return null;
    const today=M.day(now),boundary=todayBoundary(now);
    if(state.calendarDoneDay===today)return boundary+86400000;
    if(now<boundary)return boundary;
    return state.calendarAttemptDay===today?Math.max(now,state.calendarAttemptAt+180000):now;
  }
  async function run(ctx,manual=false){
    const now=Date.now(),saved=await ctx.patch(s=>s),due=nextCheck(saved,now);
    if(await ctx.stopped()||(!manual&&(due==null||due>now)))return {skipped:true};
    const today=M.day(now);
    await ctx.patch({calendarAttemptDay:today,calendarAttemptAt:now});
    // A previous City stop also stops the shared battle engine. This calendar
    // job has its own checked City stop flag, so release only the old flag.
    await ctx.battle.mutate(s=>({...s,stopRequested:false}));
    const cfg=globalThis.SailorMurimCore.normalizeConfig({enabled:true,autoDaily:true});
    const result=await ctx.battle.claimGiftCalendar(cfg);
    if(result.confirmed){
      await ctx.patch({calendarDoneDay:result.day||today,calendarClaimedAt:Date.now()});
      await ctx.log(`Календарь наград: ${result.claimed?'получено наград — '+result.claimed:'награды за сегодня уже получены'}. Получение подтверждено сервером.`);
    }else await ctx.log(`Календарь наград: получено ${result.claimed}, получение всех доступных наград пока не подтверждено. Проверю повторно через 3 минуты.`,'warn');
    return result;
  }
  globalThis.SailorCityFeatures.calendar={run,nextCheck,todayBoundary};
  if(typeof module!=='undefined')module.exports=globalThis.SailorCityFeatures.calendar;
})();
