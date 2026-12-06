(() => {
  'use strict';
  const M=globalThis.SailorCityModel,F=globalThis.SailorCityFeatures;
  const Loading=globalThis.SailorCityLoading||(typeof require==='function'?require('./data-loading/loader.js'):null);
  const Health=globalThis.SailorCityDataHealth||(typeof require==='function'?require('./data-loading/health.js'):null);
  if(!M||!F?.battles?.CityBattleEngine)throw new Error('City Cards: зависимости worker ещё не загрузились.');
  const BASE='https://api.remanga.org/api/v2/events/';
  const ALARM='sailorm-city-cards:';
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  function message(value,fallback) {
    if(typeof value==='string')return value;
    const preferred=value?.detail?.message||value?.detail||value?.message;
    if(typeof preferred==='string')return preferred;
    const fields=preferred&&typeof preferred==='object'?preferred:value;
    return fields&&typeof fields==='object'?Object.entries(fields).slice(0,6).map(([key,v])=>`${key}: ${Array.isArray(v)?v.join(', '):typeof v==='string'?v:JSON.stringify(v)}`).join('; ')||fallback:fallback;
  }
  async function api(path,{method='GET',body,query}={}) {
    const url=new URL(path.startsWith('/api/')?'https://api.remanga.org'+path:BASE+path);
    for(const [key,value] of Object.entries(query||{}))for(const item of Array.isArray(value)?value:[value])if(item!=null)url.searchParams.append(key,String(item));
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),22000);
    try {
      const res=await globalThis.ReMangaApi.fetch(url.href,{method,credentials:'include',headers:{Accept:'application/json',...(body!=null?{'Content-Type':'application/json'}:{})},body:body!=null?JSON.stringify(body):undefined,signal:ctrl.signal},{siteOrigin:'https://remanga.org'});
      const text=await res.text();let data;try{data=text?JSON.parse(text):null;}catch{data=null;}
      if(!res.ok){const e=new Error(String(message(data,`City Cards: HTTP ${res.status}`)));e.status=res.status;throw e;}
      if(data==null&&method==='GET')throw new Error('Сервер вернул ответ без данных.');
      // Покупка колоды возвращает успешный пустой ответ. Сам факт покупки
      // подтверждается отдельным чтением инвентаря, а не наличием JSON в POST.
      return data??{};
    } catch(error) {if(ctrl.signal.aborted){const e=new Error('City Cards: таймаут ответа сервера.');e.status=0;throw e;}throw error;}
    finally{clearTimeout(timer);}
  }
  async function identity(){const user=await api('/api/v2/users/current/');if(!user?.id)throw new Error('Войдите в аккаунт ReManga.');return {id:Number(user.id),username:String(user.username||'')};}
  function trackHealth(state,owner,successes,failures={}) {
    const before=Health.status(state).state,dataHealth=Health.update(state.dataHealth,owner,successes,failures),next={...state,dataHealth};
    const after=Health.status(next).state;
    if(after==='error'&&before!=='error')next.journal=[{time:Date.now(),level:'error',message:'Загрузка данных: несколько попыток завершились ошибкой. '+Object.values(failures).join('; ')},...state.journal].slice(0,120);
    else if(before==='error'&&after==='ok')next.journal=[{time:Date.now(),level:'info',message:'Получение данных Города карт восстановлено.'},...state.journal].slice(0,120);
    return next;
  }
  function initial(owner,raw={}) {const changed=raw.clockVersion!==2;return {...raw,owner,clockVersion:2,dailyDoneUntil:changed?0:M.num(raw.dailyDoneUntil),config:M.config(raw.config),status:raw.status||'idle',journal:Array.isArray(raw.journal)?raw.journal.slice(0,120):[],pending:raw.pending||null,snapshot:raw.snapshot||null,calendarDoneDay:raw.calendarDoneDay||'',nextAt:changed?0:M.num(raw.nextAt),lastError:raw.lastError||'',stopRequested:raw.stopRequested===true};}
  async function confirm(probe,get) {
    if(!probe)return false;
    if(probe.kind==='summon-stock'){
      const items=await F.summon.owned({owner:probe.owner,get}),amount=F.summon.stock(items,probe.bannerId);
      return probe.direction==='more'?amount>=probe.target:amount<=probe.target;
    }
    if(probe.kind==='summon-dust'){
      const profile=await get(probe.path);if(M.num(profile.reroll_dust)<probe.before+probe.gain)return false;
      for(const id of probe.ids){try{await get(`/api/v2/inventory/cards/${id}/`);return false;}catch(error){if(error.status!==404)throw error;}}
      return true;
    }
    const data=await get(probe.path),slot=M.array(data?.slots).find(s=>s.position===probe.position);
    switch(probe.kind) {
      case 'less':return M.num(data?.[probe.field])<probe.before;
      case 'lab-claimed':return !data.current_operation||data.current_operation.id!==probe.id||data.current_operation.is_claimed===true;
      case 'lab-start':return !!data.current_operation&&data.current_operation.id!==probe.previousId&&data.current_operation.type===probe.type;
      case 'exp-collected':return !!slot&&![...M.array(slot.uncollected),...(slot.run?.phase==='arrived'?[slot.run]:[])].some(r=>probe.starts.includes(r.started_at));
      case 'worker':return M.array(data.slots||data.workers).some(s=>String(s.position)===String(probe.position)&&Number(s.inventory_card_id??s.card?.id)===Number(probe.cardId));
      case 'building':return M.array(data.buildings).some(b=>b.building_type===probe.type&&b.level>=probe.level);
      case 'dust':return M.num(data?.dust?.stored)>probe.before;
      case 'exp-run':return !!slot?.run&&slot.run.location_code===probe.code&&probe.ids.every(id=>M.array(slot.run.inventory_card_ids).includes(id));
      case 'queue':return !!slot&&M.array(slot.queue).length>probe.before;
      case 'queue-less':return !!slot&&M.array(slot.queue).length<probe.before;
      case 'exp-recalled':return !!slot&&(!slot.run||slot.run.started_at!==probe.start||['returning','arrived'].includes(slot.run.phase));
      case 'renewed':return M.stamp(data.expires_at)>M.stamp(probe.before);
      case 'sale':return M.array(data).some(l=>Number(l.inventory_card_id??l.card?.id)===probe.cardId&&M.num(l.price)===probe.price);
      case 'card':return Object.entries(probe.before).some(([key,val])=>data[key]!==undefined&&data[key]!==val);
      case 'deck-more':return M.num(data.count,M.array(data).length)>probe.before&&M.array(data).some(d=>Number(d.awakened_deck?.id)===probe.deckId);
      case 'deck-less':return M.num(data.count,M.array(data).length)<probe.before;
      case 'equipped':return M.array(data.placements).some(p=>p.slot===probe.slot&&Number(p.artifact_item_id??p.artifact?.artifact_item_id)===probe.item);
      case 'talisman':return String(data.placement?.artifact_code)===String(probe.code);
      default:return false;
    }
  }
  class CityEngine {
    constructor(owner,{request=api,storage=chrome.storage.local,who=identity}={}) {
      this.owner=owner;this.request=request;this.storage=storage;this.who=who;this.running=null;this.writes=Promise.resolve();this.cacheAt=0;this.counter=0;
      this.sessionId=Date.now().toString(36)+Math.random().toString(36).slice(2);
      this.cardsCache=null;this.cardsPromise=null;this.cardsRevision=0;
      this.dataRevision=0;this.readQueue=new Loading.ReadQueue(6);this.reads=new Map();this.refreshJob=null;this.viewJob=null;
      this.viewJobs=new Map();this.dataLoads=0;this.queuedSquad=false;this.activeMode='';
      this.record=new Loading.Record(storage,M.stateKey(owner),storage===globalThis.chrome?.storage?.local?chrome.storage.onChanged:null);
      const battleKey=M.stateKey(owner)+':battles';
      this.battle=new F.battles.CityBattleEngine({storage:{get:async()=> (await storage.get(battleKey))[battleKey]||{},set:async value=>storage.set({[battleKey]:value})},request:async(path,options={})=>{
        const base=options.base||globalThis.SailorMurimCore.API_BASE;
        const url=new URL(path,base);
        return this.call(url.pathname+url.search,options);
      }});
    }
    async read(){return initial(this.owner,await this.record.read());}
    async patch(patch){const job=this.writes.catch(()=>{}).then(async()=>{const old=await this.read();const next=initial(this.owner,typeof patch==='function'?patch(old):{...old,...patch});await this.record.write(next);return next;});this.writes=job;return job;}
    async log(text,level='info'){return this.patch(s=>({...s,journal:[{time:Date.now(),level,message:String(text)},...s.journal].slice(0,120)}));}
    async recordSchedule(nextAt,archiveAt=null,calendarAt=null){
      const now=Date.now(),key=at=>at?Math.floor(at/60000):0,format=globalThis.SailorCityClock.format;
      return this.patch(s=>{
        const previous=s.scheduleJournal||{},current={next:key(nextAt),archive:key(archiveAt),calendar:key(calendarAt)},entries=[];
        if(current.next!==previous.next){
          if(nextAt)entries.push(`Следующая автоматическая проверка: ${format(nextAt)}`);
          else if(previous.next)entries.push('Автоматизация остановлена: запланированные проверки отменены.');
        }
        if(current.archive!==previous.archive){
          if(archiveAt)entries.push(`Архив: сбор запланирован на ${format(archiveAt)}`);
          else if(previous.archive)entries.push('Архив: запланированный сбор отменён.');
        }
        if(current.calendar!==previous.calendar){
          if(calendarAt)entries.push(`Календарь наград: следующая проверка и сбор — ${format(calendarAt)}`);
          else if(previous.calendar)entries.push('Календарь наград: автоматическая проверка отменена.');
        }
        return {...s,nextAt,scheduleJournal:current,journal:[...entries.map(message=>({time:now,level:'info',message})),...s.journal].slice(0,120)};
      });
    }
    async assertOwner(){const user=await this.who();if(Number(user.id)!==this.owner){const e=new Error('Аккаунт изменился. Действия предыдущего аккаунта остановлены.');e.code='account_changed';throw e;}}
    async stopped(){return (await this.read()).stopRequested;}
    async call(path,options={}) {
      const mutating=options.method&&options.method!=='GET';
      if(mutating){try{await this.assertOwner();if(await this.stopped())throw new Error('Выполнение остановлено.');const manual=this.manualSummonBudget&&/\/api\/v2\/(?:shop\/buy\/\d+\/|inventory\/decks\/awakened\/\d+\/open\/|inventory\/cards\/dust\/)/.test(path);if(++this.counter>M.num((await this.read()).config.maxActions,30)&&!manual)throw new Error('Достигнут предел действий за один цикл. Следующий цикл продолжит работу.');}catch(e){e.notSent=true;throw e;}}
      if(mutating){
        this.dataRevision++;this.cacheAt=0;
        if(/(?:inventory\/cards|inventory\/decks\/awakened|squad\/slot|buildings\/\d+\/(?:slots|talisman)|locations\/\d+\/raid|catacombs\/(?:levels|scrolls)|city\/(?:runes|cards|market\/lots|expeditions))/.test(path)){this.cardsRevision++;await this.patch(s=>({...s,snapshot:s.snapshot?{...s.snapshot,sectionsAt:{...s.snapshot.sectionsAt,cards:0}}:s.snapshot}));}
        return this.request(path,options);
      }
      const key=JSON.stringify([this.dataRevision,path,options.query||null]);
      if(!this.reads.has(key)){
        const job=this.readQueue.run(()=>this.request(path,options)).finally(()=>{if(this.reads.get(key)===job)this.reads.delete(key);});
        this.reads.set(key,job);
      }
      return structuredClone(await this.reads.get(key));
    }
    async loadCards(force=false,retries=1) {
      if(!force&&this.cardsCache?.revision===this.cardsRevision&&Date.now()-this.cardsCache.at<60000)return this.cardsCache.cards;
      const revision=this.cardsRevision;
      if(!this.cardsPromise||this.cardsPromise.revision!==revision) {
        const holder={revision,job:null};
        holder.job=this.battle.fetchCards().then(cards=>{if(this.cardsRevision===revision)this.cardsCache={revision,at:Date.now(),cards};return cards;}).finally(()=>{if(this.cardsPromise===holder)this.cardsPromise=null;});
        this.cardsPromise=holder;
      }
      const cards=await this.cardsPromise.job;
      if(revision!==this.cardsRevision){if(retries>0)return this.loadCards(true,retries-1);throw new Error('Карты изменились во время проверки. Обновите список ещё раз.');}
      return cards;
    }
    async get(path,query){return this.call(path,{method:'GET',query});}
    async recover(){const state=await this.read();if(!state.pending)return true;if(await confirm(state.pending.probe,(path,query)=>this.get(path,query))){
      const op=state.pending;
      await globalThis.ReMangaMutationGuard?.confirmVerified?.({accountId:this.owner,method:op.method||'POST',path:new URL(op.path.startsWith('/api/')?'https://api.remanga.org'+op.path:BASE+op.path).pathname,body:op.body||{}});
      await this.patch({pending:null,lastError:''});await this.log('Предыдущее действие подтверждено на сервере: '+state.pending.label);return true;}return false;}
    async action(op) {
      const previous=(await this.read()).pending;
      if(!(await this.recover()))throw new Error('Результат предыдущего действия ещё не подтверждён. Новые расходы приостановлены.');
      if(previous&&previous.path===op.path&&previous.kind===op.kind&&JSON.stringify(previous.body||{})===JSON.stringify(op.body||{}))return {reconciled:true};
      const pending={...op,startedAt:Date.now()};await this.patch({pending});
      try{
        const result=await this.call(op.path,{method:op.method||'POST',body:op.body||{}});
        if(op.ack==='cards'&&op.expectedCount&&Array.isArray(result)&&(result.length!==op.expectedCount||new Set(result.map(c=>Number(c.inventory_card?.id??c.id))).size!==op.expectedCount))throw Error('Сервер вернул неполный результат призыва. Проверьте инвентарь; повтор не отправлен.');
        let confirmed=op.ack==='card'?Number(result.card?.id??result.id)===Number(op.body.inventory_card_id):op.ack==='lot'?Boolean(result.id||result.lot?.id):op.ack==='cards'?Array.isArray(result)&&result.length>0&&result.every(c=>c.id||c.card?.id||c.inventory_card?.id):op.ack==='summon-dust'?Array.isArray(result.dusted_ids)&&result.dusted_ids.length===op.body.inventory_card_ids.length&&op.body.inventory_card_ids.every(id=>result.dusted_ids.map(Number).includes(Number(id))):false;
        if(!confirmed)confirmed=await confirm(op.probe,(path,query)=>this.get(path,query));
        if(!confirmed){await wait(600);confirmed=await confirm(op.probe,(path,query)=>this.get(path,query));}
        if(!confirmed)throw new Error('Ответ получен, но изменение ещё не подтверждено: '+op.label);
        await this.patch({pending:null});this.cacheAt=0;await this.log(op.label);return result;
      }catch(error){if(error.notSent||(error.status>=400&&error.status<500))await this.patch({pending:null});throw error;}
    }
    async refresh(force=false,checkDaily=false) {
      const saved=await this.read();if(!force&&saved.snapshot&&Date.now()-this.cacheAt<10000)return Loading.usable(saved.snapshot);
      if(this.refreshJob){
        const active=this.refreshJob;await active.promise;
        if(active.revision!==this.dataRevision||(checkDaily&&!active.checkDaily))return this.refresh(true,checkDaily);
        return Loading.usable((await this.read()).snapshot);
      }
      const job={revision:this.dataRevision,checkDaily,promise:null};
      job.promise=this.refreshInner(checkDaily,job.revision).finally(()=>{if(this.refreshJob===job)this.refreshJob=null;});
      this.refreshJob=job;
      const snapshot=await job.promise;
      if(job.revision!==this.dataRevision)return this.refresh(true,checkDaily);
      return Loading.usable(snapshot);
    }
    async refreshInner(checkDaily,revision,fields=null) {
      const saved=await this.read();
      this.dataLoads++;
      await this.patch({dataLoading:true,dataError:''});
      let timer=null,publishing=Promise.resolve(),pending={},errors={},times={};
      const flush=()=>{
        clearTimeout(timer);timer=null;
        const values=pending,failures=errors,sectionTimes=times;pending={};errors={};times={};
        if(!Object.keys(values).length&&!Object.keys(failures).length)return publishing;
        publishing=publishing.then(async()=>{
          await this.assertOwner();if(revision!==this.dataRevision)return;
          await this.patch(s=>{
            if(revision!==this.dataRevision)return s;
            const previous=s.snapshot?.owner===this.owner?s.snapshot:{};
            const nextErrors={...previous.errors,...failures};for(const key of Object.keys(values))delete nextErrors[key];
            return trackHealth({...s,snapshot:{...previous,...values,owner:this.owner,errors:nextErrors,sectionsAt:{...previous.sectionsAt,...sectionTimes}}},this.owner,Object.keys(values),failures);
          });
        });
        // The final await below propagates errors without unhandled rejections.
        publishing.catch(()=>{});return publishing;
      };
      const stage=(key,value,error)=>{
        if(error)errors[key]=String(error.message||error);
        else{pending[key]=value;times[key]=Date.now();}
        if(!timer)timer=setTimeout(flush,120);
      };
      try{
      await this.assertOwner();
      if(!fields||fields.includes('profile')||!saved.snapshot?.joined){
        let profile;try{profile=await this.get('card-battle/profile/');}catch(error){if(error.status!==404)throw error;const snapshot={at:Date.now(),joined:false,owner:this.owner,errors:{}};await this.assertOwner();await this.patch(s=>revision===this.dataRevision?trackHealth({...s,snapshot},this.owner,['connection','profile']):s);return snapshot;}
        stage('profile',profile);stage('joined',true);
      }
      const reads={city:'city/',archive:'city/archive/',laboratory:'city/laboratory/',expeditions:'city/expeditions/',expeditionLocations:'city/expeditions/locations/',squad:'card-battle/squad/',daily:'card-battle/daily/',balances:'eventpoint-balance/',shards:'city/shards/',marketRules:'city/market/rules/',myLots:'city/market/lots/my/',catacombs:'card-battle/catacombs/state/',potions:'card-battle/potions/',inventory:'city/inventory/',locations:'card-battle/locations/',summonShop:'/api/v2/shop/decks/awakened/?is_event=true&count=20'};
      if(fields)for(const key of Object.keys(reads))if(!fields.includes(key))delete reads[key];
      if(fields?.includes('summonCatalog')){try{stage('summonCatalog',await F.summon.catalog(this.context(saved.config)));}catch(error){stage('summonCatalog',null,error);}}
      if(!checkDaily&&M.num(saved.dailyDoneUntil)>Date.now()&&M.array(saved.snapshot?.daily).length&&M.array(saved.snapshot.daily).every(t=>t.is_claimed)){
        if(!fields||fields.includes('daily'))stage('daily',saved.snapshot.daily);delete reads.daily;
      }
      await Promise.all([
        Loading.parallel(Object.entries(reads),5,async([key,path])=>{try{stage(key,await this.get(path));}catch(e){stage(key,null,e);}}),
        (async()=>{if(fields&&!fields.includes('cards'))return;try{stage('cards',await this.loadCards(checkDaily));}catch(e){stage('cards',null,e);}})()
      ]);
      await flush();
      const snapshot=(await this.read()).snapshot||{};
      const daily=M.array(snapshot.daily),resets=daily.map(t=>M.stamp(t.reset_at)).filter(at=>Number.isFinite(at)&&at>Date.now());
      const dailyDoneUntil=!snapshot.errors?.daily&&daily.length&&daily.every(t=>t.is_claimed)&&resets.length===daily.length?Math.min(...resets):0;
      await this.assertOwner();if(revision===this.dataRevision){if(!fields)this.cacheAt=Date.now();await this.patch(s=>revision===this.dataRevision?trackHealth({...s,snapshot:{...s.snapshot,at:Date.now()},dailyDoneUntil},this.owner,['connection']):s);}
      return (await this.read()).snapshot;
      }catch(error){await this.patch(s=>error.code==='account_changed'?{...s,dataError:error.message}:trackHealth({...s,dataError:error.message},this.owner,[],{connection:error.message}));throw error;}
      finally{clearTimeout(timer);await publishing.catch(()=>{});this.dataLoads--;await this.patch({dataLoading:this.dataLoads>0});}
    }
    async placementSnapshot(fields=globalThis.SailorCityAssignments.required) {
      for(let attempt=0;attempt<2;attempt++) {
        const revision=this.dataRevision;
        await this.refreshInner(true,revision,fields);
        if(revision!==this.dataRevision)continue;
        return globalThis.SailorCityAssignments.assertReady(Loading.usable((await this.read()).snapshot),fields.filter(key=>key!=='profile'));
      }
      throw new Error('Данные карт изменились во время подбора. Повторите проверку.');
    }
    async summonInner(payload,dustOnly=false){
      this.counter=0;this.manualSummonBudget=true;
      try{
        await this.assertOwner();
        if(!(await this.recover()))throw Error('Предыдущее действие ещё не подтверждено. Повторное открытие приостановлено.');
        const state=await this.read();await this.patch({status:'running',stopRequested:false,lastError:'',lastRunAt:Date.now()});
        const ctx=this.context(state.config);
        if(dustOnly){
          const receipt=structuredClone(state.summonReceipt);
          if(!receipt||receipt.owner!==this.owner||receipt.id!==payload.receiptId)throw Error('Результат призыва уже изменился. Откройте актуальный список карт.');
          receipt.phase=receipt.done===receipt.requested?'complete':'stopped';receipt.dustPhase='running';delete receipt.dustError;delete receipt.error;await this.patch({summonReceipt:receipt});
          await F.summon.dust(ctx,receipt,globalThis.SailorCitySummonModel.dustPolicy(state.config.summonDustPolicies?.[receipt.bannerId]));
          receipt.dustPhase='complete';await this.patch({summonReceipt:receipt});await F.summon.publish(ctx,receipt.bannerId);
        }else await F.summon.open(ctx,payload,false);
        await this.patch({status:await this.stopped()?'stopped':'idle',lastSuccessAt:Date.now()});
      }catch(error){await this.patch(s=>({...s,status:s.stopRequested?'stopped':'error',lastError:String(error.message||error),...(dustOnly&&s.summonReceipt?.id===payload.receiptId?{summonReceipt:{...s.summonReceipt,dustPhase:'error',dustError:String(error.message||error)}}:{})}));await this.log(error.message,'error');}
      finally{this.manualSummonBudget=false;await this.schedule();}
      return this.read();
    }
    context(config) {
      const self=this;
      return {owner:this.owner,sessionId:this.sessionId,config,battle:this.battle,state:null,assertOwner:()=>self.assertOwner(),get:(p,q)=>self.get(p,q),action:op=>self.action(op),refresh:(force)=>self.refresh(force),placements:fields=>self.placementSnapshot(fields),patch:p=>self.patch(p),log:(m,l)=>self.log(m,l),stopped:()=>self.stopped()};
    }
    async run(mode='configured') {
      if(this.running)return this.running;
      this.activeMode=mode;const job=this.runInner(mode).finally(()=>{if(this.running===job){this.running=null;this.activeMode='';}});this.running=job;return job;
    }
    async requestSquad() {
      if(this.queuedSquad||this.activeMode==='squad')return this.read();
      if(!this.running){this.run('squad').catch(()=>{});await wait(30);return this.read();}
      this.queuedSquad=true;
      const active=this.running,published=this.patch(s=>({...s,squadRun:{workerSession:this.sessionId,status:'queued',startedAt:Date.now(),message:'Подбор начнётся после текущего действия City Cards'}}));
      const job=Promise.resolve(active).catch(()=>{}).then(async()=>{
        await published;
        if(await this.stopped())return this.patch(s=>({...s,squadRun:{...s.squadRun,status:'stopped',finishedAt:Date.now(),message:'Подбор отменён кнопкой остановки'}}));
        this.activeMode='squad';return this.runInner('squad');
      }).catch(async error=>{await this.patch(s=>({...s,squadRun:{...s.squadRun,status:'error',finishedAt:Date.now(),message:error.message}}));}).finally(()=>{this.queuedSquad=false;if(this.running===job){this.running=null;this.activeMode='';}});
      this.running=job;job.catch(()=>{});await published;return this.read();
    }
    async runInner(mode) {
      this.counter=0;await this.assertOwner();const before=await this.read();
      const modes=new Set(mode==='configured'?Object.keys(M.defaults).filter(k=>before.config[k]===true&&k!=='enabled'):[mode]);
      if(mode==='all')for(const key of ['collect','squad',...Object.keys(M.defaults).filter(k=>before.config[k]===true)])modes.add(key);
      await this.patch({status:'running',stopRequested:false,lastError:'',lastRunAt:Date.now(),runMode:mode,...(mode==='squad'?{squadRun:{workerSession:this.sessionId,status:'loading',startedAt:Date.now(),message:'Проверяю карты и их занятость'}}:{})});
      try {
        if(!(await this.recover()))throw new Error('Ожидается серверное подтверждение предыдущего действия; повтор не отправлен.');
        await this.battle.recoverInterruptedWorker();
        await this.battle.recoverPending();
        if(mode==='squad'){
          const snap=await this.placementSnapshot(['profile',...globalThis.SailorCityAssignments.required]);
          if(!snap.joined)throw new Error('Нужно вступить в City Cards.');
          await this.patch(s=>({...s,squadRun:{...s.squadRun,status:'selecting',message:'Подбираю карты и сверяю позиции с сервером'}}));
          const ctx=this.context(before.config);ctx.squadSnapshot=snap;
          const result=(await F.battles.run(ctx,new Set(['squad']))).squad;
          await this.refreshInner(false,this.dataRevision,['squad']);
          const saved=await this.read(),actual=saved.snapshot?.squad;
          const complete=result?.complete&&!saved.snapshot?.errors?.squad&&Array.isArray(actual?.slot_ids)&&result.selected.every((id,index)=>String(actual.slot_ids[index])===String(id));
          if(await this.stopped())throw new Error('Подбор отряда остановлен.');
          if(!complete)throw new Error('Подбор ещё не подтверждён сервером. Проверьте состав отряда.');
          const power=M.num(actual.squad_power),message=result.changed?`Отряд подобран: ${actual.slot_ids.filter(Boolean).length} карт, сила ${power}. Состав подтверждён сервером.`:`Состав уже соответствует подбору. Сила ${power}; изменения не требуются.`;
          await this.patch(s=>({...s,status:'idle',lastSuccessAt:Date.now(),squadRun:{...s.squadRun,status:'complete',finishedAt:Date.now(),message,result:{...result,power}}}));
          await this.log(message);
          return this.read();
        }
        const snap=mode==='calendar'?{joined:true}:mode==='workers'?await this.placementSnapshot(['profile',...globalThis.SailorCityAssignments.required]):await this.refresh(true);if(!snap.joined)throw new Error('Нужно вступить в City Cards.');
        const ctx=this.context(before.config);ctx.state=await this.read();
        ctx.manualCollection=mode==='collect'||mode==='archive';
        if((modes.has('calendarAuto')||modes.has('calendar'))&&!await this.stopped())await F.calendar.run(ctx,mode==='calendar');
        if(modes.has('collect'))await F.collection.run(ctx);
        else if((modes.has('archiveAuto')||modes.has('archive'))&&!await this.stopped())await F.collection.archive(ctx);
        if(modes.has('expeditions')&&!modes.has('collect')&&!await this.stopped())await F.collection.expeditions(ctx);
        if(modes.has('reading')&&!await this.stopped()){await F.collection.reading(ctx);if(!(ctx.state.dailyDoneUntil>Date.now()))this.cardsRevision++;}
        if(modes.has('summon')&&!await this.stopped())await F.summon.run(ctx);
        if(modes.has('enhance')&&!await this.stopped())await F.inventory.run(ctx);
        if(mode!=='calendar')await F.battles.run(ctx,modes);
        if(mode!=='calendar'&&!await this.stopped())await F.buildings.run(ctx,modes);
        if(modes.has('expeditions')&&!await this.stopped())await F.expeditions.run(ctx);
        if(modes.has('laboratory')&&!await this.stopped())await F.laboratory.run(ctx);
        if(modes.has('renewLots')&&!await this.stopped())await F.market.run(ctx);
        if(modes.has('collect')&&!await this.stopped()){ctx.state=await this.read();await F.collection.run(ctx);}
        if(mode==='workers')await this.refreshInner(false,this.dataRevision,['archive','laboratory','squad']);else if(mode!=='calendar')await this.refresh(true);
        await this.patch({status:await this.stopped()?'stopped':'idle',lastSuccessAt:Date.now()});await this.log('Цикл City Cards завершён.');
      }catch(error){const stopped=await this.stopped();await this.patch(s=>({...s,status:stopped?'stopped':'error',lastError:error.message,...(mode==='squad'?{squadRun:{...s.squadRun,status:stopped?'stopped':'error',finishedAt:Date.now(),message:error.message}}:{})}));await this.log(error.message,'error');}
      finally{await this.schedule();}
      return this.read();
    }
    async schedule() {
      const state=await this.read(),now=Date.now(),snap=state.snapshot||{},cfg=state.config;
      if(!cfg.enabled){await chrome.alarms.clear(ALARM+this.owner);await this.recordSchedule(0);return;}
      const times=[M.boundary(now)];
      const future=value=>{const at=M.stamp(value);if(Number.isFinite(at)&&at>now)times.push(at+1500);};
      if(state.pending||state.status==='error')times.push(now+180000);
      if(cfg.collect){
        if(M.array(snap.daily).some(t=>!t.is_claimed&&M.num(t.progress)>=M.num(t.target_value)&&M.num(t.target_value)>0)||['daily','archive','laboratory','expeditions'].some(key=>snap.errors?.[key]))times.push(now+180000);
        for(const t of M.array(snap.daily))future(t.reset_at);
      }
      const calendarAt=F.calendar?.nextCheck(state,now);if(calendarAt!=null)times.push(Math.max(now+30000,calendarAt));
      const archiveAt=globalThis.SailorCityAutomation?.archiveAt(state,now);if(archiveAt!=null)times.push(Math.max(now+30000,archiveAt));
      if(cfg.collect||cfg.laboratory)future(snap.laboratory?.current_operation?.finishes_at);
      if(cfg.collect||cfg.expeditions)for(const slot of M.array(snap.expeditions?.slots)){future(slot.run?.returns_at);future(slot.run?.ends_at);}
      if(cfg.reading&&M.array(snap.daily).some(t=>t.category==='read_chapters'&&!t.is_claimed&&t.progress<t.target_value))times.push(now+180000);
      if(cfg.raids||cfg.catacombs){future(snap.profile?.energy_next_at);future(snap.profile?.energy_full_at);if(state.status==='error')times.push(now+180000);}
      if(cfg.raids&&this.battle.chooseRaidTarget(M.array(snap.locations),M.num(snap.profile?.energy_current),{raidMode:cfg.raidMode,minEnergyReserve:cfg.energyReserve},M.num(snap.squad?.squad_power)))times.push(now+180000);
      if(cfg.pvp&&M.num(snap.squad?.squad_power)>0){const combat=await this.battle.readState();times.push(Math.max(now+35000,M.num(combat.nextPvpAt),now+M.num(snap.profile?.pvp_cooldown_seconds)*1000+2000));}
      const A=globalThis.SailorCityAssignments;
      const unfinished=(cfg.upgrades&&M.array(snap.city?.buildings).some(b=>b.is_unlocked&&b.next_level&&M.num(b.next_level.level)<=cfg.maxUpgradeLevel))
        ||(cfg.expeditions&&M.array(snap.expeditions?.slots).some(s=>s.is_unlocked&&!s.run))
        ||(cfg.laboratory&&!snap.laboratory?.current_operation)
        ||(cfg.workers&&!A.required.some(key=>snap.errors?.[key]||!snap[key])&&['archive','laboratory'].some(source=>A.slots(snap,source).some(slot=>slot.state==='available'&&A.chooseWorker(snap,source,slot,cfg))))
        ||(cfg.summon&&state.summonReceipt?.phase!=='interrupted'&&(state.summonDay!==M.day(now)||M.num(state.summonCount)<cfg.maxSummonsPerDay));
      if(unfinished)times.push(now+cfg.automationIntervalMinutes*60000);
      const nextAt=Math.max(now+30000,Math.min(...times));
      chrome.alarms.create(ALARM+this.owner,{when:nextAt});await this.recordSchedule(nextAt,archiveAt!=null&&!snap.errors?.archive?Math.max(now+30000,archiveAt):null,calendarAt!=null?Math.max(now+30000,calendarAt):null);
    }
    async command(command,payload={},verifiedOwner=null) {
      if(Number(verifiedOwner)!==this.owner)await this.assertOwner();
      const previous=await this.read();
      if(!this.running&&['opening','dusting'].includes(previous.summonReceipt?.phase)&&previous.summonReceipt.workerSession&&previous.summonReceipt.workerSession!==this.sessionId)await this.patch({status:'error',lastError:'Призыв прерван перезапуском расширения. Уже полученные карты сохранены; проверьте результат перед новым открытием.',summonReceipt:{...previous.summonReceipt,phase:'interrupted'}});
      if(!this.running&&((previous.status==='running'&&previous.runMode==='squad')||previous.squadRun?.status==='queued')&&previous.squadRun?.workerSession!==this.sessionId)await this.patch(s=>({...s,status:'error',squadRun:{...s.squadRun,status:'interrupted',message:'Подбор прерван перезапуском расширения. Проверьте состав и запустите подбор снова.'}}));
      if(command==='status'){if(payload.refresh)await this.refresh(true,true);return this.read();}
      if(command==='view'){
        const state=await this.read();
        const wanted=Loading.viewFields[payload.section],fields=wanted?.filter(key=>payload.refresh||state.snapshot?.errors?.[key]||!state.snapshot?.sectionsAt?.[key]||Date.now()-state.snapshot.sectionsAt[key]>Loading.ttl(key));
        const key=payload.section||'all';
        const needed=fields?fields.length>0:payload.refresh||state.dataLoading||!state.snapshot?.at||Date.now()-state.snapshot.at>30000;
        if(needed&&!this.viewJobs.has(key)){
          const load=async()=>{for(let attempt=0;attempt<2;attempt++){const revision=this.dataRevision;if(fields)await this.refreshInner(payload.refresh===true,revision,fields);else await this.refresh(true,payload.refresh===true);if(revision===this.dataRevision)return;}};
          const job=load().catch(()=>{}).finally(()=>{this.viewJobs.delete(key);if(this.viewJob===job)this.viewJob=null;});
          this.viewJobs.set(key,job);this.viewJob=job;
        }
        return {...state,dataLoading:!!(this.viewJobs.size||this.refreshJob)};
      }
      if(command==='configure'){const state=await this.patch(s=>({...s,config:M.config({...s.config,...payload})}));if(Object.keys(payload).every(key=>['automationCollapsed','accountId'].includes(key)))return state;await this.schedule();if(payload.enabled===true)this.run('configured').catch(()=>{});return this.read();}
      if(command==='stop'){await this.patch(s=>({...s,status:'stopping',stopRequested:true,config:{...s.config,enabled:false}}));await this.battle.stop('stopped');await this.schedule();return this.read();}
      if(command==='reconcile'){await this.recover();await this.refresh(true);return this.read();}
      if(command==='run'){
        if(payload.mode==='squad')return this.requestSquad();
        if(this.running){const state=await this.read();if(['running','stopping'].includes(state.status))return state;await this.running;}
        this.run(payload.mode||'configured').catch(()=>{});await wait(30);return this.read();
      }
      if(command==='summon-details'){
        const state=await this.read(),id=Number(payload.id),old=state.summonDetails?.[id];
        if(old&&Date.now()-old.fetchedAt<30000)return state;
        const detail=await F.summon.details(this.context(state.config),id);
        return this.patch(s=>({...s,summonDetails:{...s.summonDetails,[id]:detail}}));
      }
      if(command==='summon-open'||command==='summon-dust'){
        if(this.running)throw Error('Дождитесь завершения текущей операции.');
        const job=this.summonInner(payload,command==='summon-dust').finally(()=>{if(this.running===job)this.running=null;});this.running=job;job.catch(()=>{});await wait(30);return this.read();
      }
      if(this.running)throw new Error('Сначала остановите текущий цикл City Cards.');
      await this.patch({stopRequested:false});this.counter=0;
      if(command==='join'){await this.call('card-battle/join/',{method:'POST',body:{}});await this.refresh(true);return this.read();}
      if(command==='card'){await F.inventory.card(this.context((await this.read()).config),payload.kind,payload.id,payload);await this.refresh(true);return this.read();}
      if(command==='sell'){await F.market.sell(this.context((await this.read()).config),payload.id,payload.price);await this.refresh(true);return this.read();}
      if(command==='equip'){await F.equipment.equip(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      if(command==='rune'){await F.inventory.rune(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      if(command==='laboratory-selected'){await F.laboratory.selected(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      if(command==='expedition-control'){await F.expeditions.control(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      throw new Error('Неизвестная команда City Cards.');
    }
  }
  const engines=new Map();
  const engineFor=id=>{if(!engines.has(id))engines.set(id,new CityEngine(id));return engines.get(id);};
  const exported={CityEngine,confirm,initial,api,identity,ALARM};
  globalThis.SailorCityCore=exported;
  if(typeof module!=='undefined')module.exports=exported;
  if(globalThis.chrome?.runtime?.id) {
    let activeOwner=0;
    const activate=async user=>{if(activeOwner!==user.id){activeOwner=user.id;await chrome.storage.local.set({'sailorm-city-current-account':user.id});if(chrome.alarms.getAll)for(const alarm of await chrome.alarms.getAll())if(alarm.name.startsWith(ALARM)&&alarm.name!==ALARM+user.id)await chrome.alarms.clear(alarm.name);}};
    globalThis.SailorCityBackground={handle:async(command,payload)=>{const user=await identity();await activate(user);if(payload?.accountId&&Number(payload.accountId)!==user.id)throw new Error('Аккаунт изменился. Обновите вкладку City Cards перед действием.');const state=await engineFor(user.id).command(command,payload,user.id);return {...state,username:user.username};}};
    chrome.alarms.onAlarm.addListener(alarm=>{if(!alarm.name.startsWith(ALARM))return;const owner=Number(alarm.name.slice(ALARM.length));identity().then(async user=>{if(user.id!==owner){await chrome.alarms.clear(alarm.name);return;}const engine=engineFor(owner);if((await engine.read()).config.enabled)await engine.run();}).catch(()=>{});});
    const startup=async()=>{
      for(const name of ['sailorm-murim-worker','sailorm-murim-pvp-ready','sailorm-murim-calendar-check','sailorm-murim-calendar-next-day','sailorm-murim-auto'])await chrome.alarms.clear(name);
      const user=await identity();await activate(user);
      const engine=engineFor(user.id),state=await engine.read();
      if(state.config.enabled&&(!state.nextAt||state.nextAt<=Date.now()))engine.run().catch(()=>{});
      else await engine.schedule();
    };
    chrome.runtime.onStartup.addListener(()=>startup().catch(()=>{}));
    chrome.runtime.onInstalled.addListener(()=>startup().catch(()=>{}));
    let cookieTimer=null;
    chrome.cookies?.onChanged?.addListener(change=>{
      if(!['auth:token','auth:server-token'].includes(change.cookie?.name)||!String(change.cookie?.domain||'').includes('remanga.org'))return;
      clearTimeout(cookieTimer);cookieTimer=setTimeout(()=>startup().catch(()=>{}),750);
    });
    startup().catch(()=>{});
  }
})();
