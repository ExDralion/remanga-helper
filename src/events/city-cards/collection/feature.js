(() => {
  'use strict';
  const { array, num, stamp } = globalThis.SailorCityModel;
  const Automation=globalThis.SailorCityAutomation||(typeof require==='function'?require('../automation/policy.js'):null);
  async function archive(ctx,snapshot=null){
    const snap=snapshot||await ctx.refresh(),saved=await ctx.patch(s=>s);
    if(!snap.archive){if(ctx.manualCollection)throw Error('Архив не обновлён. Повторите загрузку данных.');return;}
    if(num(snap.archive.stored)<=0||(!ctx.manualCollection&&!Automation.archiveDue({...saved,snapshot:snap})))return;
    await ctx.action({kind:'archive',path:'city/archive/claim/',probe:{path:'city/archive/',kind:'less',field:'stored',before:num(snap.archive.stored)},label:`Собран архив: ${Math.floor(num(snap.archive.stored))}`});
    await ctx.patch({archiveLastCollectedAt:Date.now()});
  }
  async function expeditions(ctx,snapshot=null){
    const snap=snapshot||await ctx.refresh();
    for(const slot of array(snap.expeditions?.slots)){
      const runs=[...array(slot.uncollected),...(slot.run?.phase==='arrived'?[slot.run]:[])];
      if(!runs.length||await ctx.stopped())continue;
      await ctx.action({kind:'exp-collect',path:`city/expeditions/${slot.position}/collect/`,probe:{path:'city/expeditions/',kind:'exp-collected',position:slot.position,starts:runs.map(r=>r.started_at)},label:`Собрана экспедиция ${slot.position}`});
    }
  }
  async function run(ctx) {
    const cfg = globalThis.SailorMurimCore.normalizeConfig({enabled:true,autoDaily:true});
    const daily=ctx.state.dailyDoneUntil>Date.now()?{claimed:0}:await ctx.battle.claimDaily(cfg);
    if(daily.claimed)await ctx.log(`Получены награды ежедневных заданий: ${daily.claimed}`);
    let snap=await ctx.refresh();
    if(ctx.manualCollection||ctx.config.archiveAuto)await archive(ctx,snap);
    const op=snap.laboratory?.current_operation;
    if(op&&!op.is_claimed&&stamp(op.finishes_at)<=Date.now()) await ctx.action({kind:'lab-claim',path:'city/laboratory/operations/current/claim/',probe:{path:'city/laboratory/',kind:'lab-claimed',id:op.id},label:'Собрана лаборатория'});
    await expeditions(ctx,snap);
    if(!(ctx.state.dailyDoneUntil>Date.now()))await ctx.battle.claimDaily(cfg);
  }
  async function reading(ctx) {
    if(ctx.state.dailyDoneUntil>Date.now())return;
    if(typeof globalThis.SailorCityReadChapter!=='function')throw new Error('Не загружен общий модуль чтения.');
    for(let i=0;i<ctx.config.maxReads&&!await ctx.stopped();i++) {
      const tasks=array(await ctx.get('card-battle/daily/')).filter(t=>t.category==='read_chapters'&&!t.is_claimed&&num(t.progress)<num(t.target_value));
      if(!tasks.length)break;
      const before=Math.max(...tasks.map(t=>num(t.progress)));
      const result=await globalThis.SailorCityReadChapter(ctx.owner);
      if(result?.busy){await ctx.log('Чтение занято ежедневной нормой; задания события проверю после неё.');break;}
      await new Promise(r=>setTimeout(r,1200));
      const after=array(await ctx.get('card-battle/daily/'));
      if(!after.some(t=>tasks.some(old=>old.id===t.id)&&num(t.progress)>before)){await ctx.log('Глава отправлена; сервер ещё не увеличил прогресс. Дополнительное чтение остановлено до проверки.');break;}
      await ctx.log(`Задания чтения: ${Math.max(...after.filter(t=>t.category==='read_chapters').map(t=>num(t.progress)))}`);
    }
  }
  globalThis.SailorCityFeatures.collection={run,reading,archive,expeditions};
})();
