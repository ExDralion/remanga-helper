(() => {
  'use strict';
  const Layout=globalThis.SailorCityLayout||(typeof require==='function'?require('./layout/layout.js'):null);
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const arr=value=>Array.isArray(value)?value:(value?.results||[]);
  const format=value=>Number(value||0).toLocaleString('ru-RU');
  const time=value=>globalThis.SailorCityClock.format(value);
  const labels={collect:'Сбор наград',reading:'Задания на чтение',squad:'Подбор отряда',raids:'Библиотека миров',pvp:'PvP по кулдауну',catacombs:'Катакомбы',skipMiniGames:'Пропуск мини-игр с результатом «победа»',potions:'Использовать зелья',scrolls:'Использовать свитки',workers:'Назначать работников',upgrades:'Улучшать здания',dust:'Загружать пыль в город',expeditions:'Отправлять экспедиции',queueExpeditions:'Заполнять очередь экспедиций',laboratory:'Запускать рецепт лаборатории',enhance:'Точить карты',renewLots:'Продлевать свои лоты',summon:'Призыв выбранного баннера за серебро'};
  const buildings={1:'Главное здание',2:'Зал славы',3:'Библиотека миров',4:'Лаборатория чудес',5:'Аукцион',6:'Архив',7:'Центр экспедиций',8:'Лаборатория'};
  const recipeLabel=type=>({forge_basic_rune:'Создать обычную руну',forge_advanced_rune:'Создать продвинутую руну',forge_artifact:'Перековать артефакт',disassemble_basic_rune:'Разобрать обычную руну',disassemble_advanced_rune:'Разобрать продвинутую руну',disassemble_artifact:'Разобрать артефакт',recraft_ev_cards:'Пересоздать EV-карты'}[type]||type);
  const reason=value=>({not_enough_resource:'недостаточно материалов',not_enough_silver:'недостаточно серебра',workers_required:'нужны подходящие работники',artifact_required:'нужно выбрать артефакт',building_level_too_low:'нужен более высокий уровень здания',cards_required:'нужно выбрать карты'}[value]||value||'условия ещё не выполнены');
  const costLabel=cost=>`${format(cost.amount)} ${{event_points:'серебра',silver:'серебра',artifact_combat:'боевых артефактов',artifact_utility:'городских артефактов',dust:'пыли'}[cost.currency]||cost.name||cost.currency}`;
  const tabs=[['overview','Обзор'],['collect','Награды и задания'],['city','Город'],['expeditions','Экспедиции'],['laboratory','Лаборатория'],['battles','Бои'],['inventory','Карты'],['equipment','Снаряжение'],['summon','Призыв'],['market','Аукцион'],['settings','Автоматизация'],['journal','Журнал']];
  const styles=`.cc{color:inherit;font:inherit;display:grid;gap:16px}.cc *{box-sizing:border-box}.cc h3,.cc h4,.cc p{margin:0}.cc h3{font-size:19px}.cc p,.cc small{line-height:1.55}.cc small,.cc-muted{opacity:.72}.cc-box{padding:18px;border:1px solid color-mix(in srgb,currentColor 17%,transparent);border-radius:17px;background:color-mix(in srgb,currentColor 3%,transparent);display:grid;gap:13px}.cc-hero{background:linear-gradient(130deg,#2875f21c,#8d59ee12)}.cc-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.cc-between{justify-content:space-between}.cc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}.cc-stat b{display:block;font-size:25px;margin-top:8px}.cc button,.cc select,.cc input{font:inherit;color:inherit;background:color-mix(in srgb,currentColor 5%,transparent);border:1px solid color-mix(in srgb,currentColor 22%,transparent);border-radius:10px;padding:10px 13px;min-height:40px}.cc button{cursor:pointer;font-weight:700}.cc button:hover{background:color-mix(in srgb,currentColor 11%,transparent)}.cc button:disabled{opacity:.5;cursor:default}.cc button.cc-primary{background:linear-gradient(120deg,#2875f2,#7948eb);color:#fff;border:0}.cc button.cc-stop{color:#e7596d;border-color:#e7596d88}.cc-nav{display:flex;gap:7px;flex-wrap:wrap}.cc-nav button{min-height:36px;padding:8px 12px}.cc-nav .on{box-shadow:inset 0 0 0 2px #5889f0}.cc-alert{padding:13px;border-radius:12px;border:1px solid #d9903388;background:#d9903310;overflow-wrap:anywhere}.cc-item{padding:12px 0;border-top:1px solid color-mix(in srgb,currentColor 12%,transparent)}.cc-item:first-child{border-top:0}.cc label{display:grid;gap:8px}.cc label.cc-check{display:flex;align-items:center;gap:10px}.cc-check input{accent-color:#527ff0;min-height:20px;width:19px}.cc input[type=number]{width:100%}.cc select{max-width:100%;background-color:var(--panel,#202b41)}.cc option{background:#fff;color:#17213a}.cc label span{font-size:12px;opacity:.8}.cc progress{width:100%;height:7px;accent-color:#4b89ef}.cc-card-image{width:45px;height:64px;object-fit:cover;border-radius:7px}.cc a{color:#538cf2}.cc-log{font-size:12px;line-height:1.55}.cc-code{font-family:monospace;overflow-wrap:anywhere}@media(max-width:650px){.cc-box{padding:13px}.cc-grid{grid-template-columns:1fr 1fr}}`;
  function create({call,onChange,onDataStatus=()=>{}}) {
    const boundHosts=new WeakSet();
    let model=null,tab='overview',loading=false,error='',loaded=false,busy=false,generation=0;
    let settingsWrites=Promise.resolve(),settingsSeq=0;
    const pendingSettings=new Map();
    const withPendingSettings=fresh=>pendingSettings.size?{...fresh,config:Object.assign({},fresh.config,...pendingSettings.values())}:fresh;
    let queuedLoad=null;
    let selectedBanner=0,showSummonReceipt=false,summonReceiptAfter=0,summonCount=1,summonResultLimit=80;
    const Summon=globalThis.SailorCitySummonModel;
    let inventoryView={query:'',rank:'all',assignment:'all',sort:'power',page:1};
    const expanded=new Map(),groupTabs={};
    let boundHost=null,activeCommandMode='',squadSending=false,squadRequestAt=0,squadFeedbackTimer=null;
    function syncLoading(){const button=boundHost?.querySelector('[data-cc-command="refresh"]');if(button)button.disabled=Boolean(loading||model?.dataLoading||busy);}
    const tabFields={overview:['profile','balances','squad','city','daily','archive','laboratory','expeditions'],collect:['daily'],city:['city','archive','laboratory'],expeditions:['expeditions','expeditionLocations'],laboratory:['laboratory'],battles:['profile','squad','catacombs','locations','potions'],inventory:['cards'],equipment:['inventory','cards'],summon:['summonCatalog','balances'],market:['myLots','marketRules'],settings:['city','archive','laboratory','expeditions','expeditionLocations','summonCatalog']};
    function viewSignature(value){
      const s=value?.snapshot||{};
      return JSON.stringify([value?.owner,value?.config,value?.status,value?.runMode,value?.squadRun,value?.nextAt,value?.pending,value?.summonReceipt,value?.summonDetails,s.joined,(tabFields[tab]||[]).map(key=>s.sectionsAt?.[key]||0),tab==='battles'?[s.squad?.slot_ids,s.squad?.squad_power]:null,tab==='journal'?value?.journal:null]);
    }
    const editing=root=>{const el=root?.activeElement;return !!el?.closest?.('.cc')&&(['INPUT','SELECT','TEXTAREA'].includes(el.tagName)||Boolean(el.closest('.cc-auto-field')));};
    let controlPointer=false,pendingPaint=false;
    function syncSquadFeedback(){
      const run=model?.squadRun;
      if(squadRequestAt&&run?.startedAt>=squadRequestAt&&['complete','error','stopped','interrupted'].includes(run.status))squadRequestAt=0;
      clearTimeout(squadFeedbackTimer);squadFeedbackTimer=null;
      const left=Number(run?.finishedAt||0)+2000-Date.now();
      if(run?.status==='complete'&&left>0)squadFeedbackTimer=setTimeout(()=>{squadFeedbackTimer=null;notify(true);},left+10);
    }
    const notify=(background=false)=>{syncSquadFeedback();if(controlPointer){pendingPaint=true;return;}onChange(background);};
    function changeDust(update){
      if(!selectedBanner||!Summon)return;
      const all=model.config.summonDustPolicies||{},next=update(Summon.dustPolicy(all[selectedBanner]));
      command('configure',{summonDustPolicies:{...all,[selectedBanner]:next}});
    }
    async function load(refresh=false){
      if(loading){queuedLoad={refresh:refresh||queuedLoad?.refresh};return;}const ticket=++generation,section=tab;loading=true;error='';if(!model)queueMicrotask(notify);else syncLoading();
      try{const fresh=await call('view',{refresh,section:tab});if(ticket===generation){model=withPendingSettings(fresh);onDataStatus(model?.owner,null);}}
      catch(e){if(ticket===generation)onDataStatus(model?.owner,e.message);}
      finally{if(ticket===generation){loading=false;loaded=true;notify(true);if(queuedLoad||section!==tab){const next=queuedLoad;queuedLoad=null;load(next?.refresh===true);}}}
    }
    async function command(name,payload={}){
      const owner=model?.owner,ticket=generation;
      if(name==='run'&&payload.mode==='squad'){
        if(squadSending||squadRequestAt||model?.squadRun?.status==='queued'||(model?.status==='running'&&model?.runMode==='squad'))return;
        squadSending=true;squadRequestAt=Date.now();error='';notify();
        try{
          const fresh=await call(name,{...payload,accountId:owner});
          if(ticket===generation){model=withPendingSettings(fresh);squadRequestAt=['queued','loading','selecting'].includes(fresh.squadRun?.status)?fresh.squadRun.startedAt||squadRequestAt:0;}
        }catch(e){if(ticket===generation){squadRequestAt=0;error=e.message;}}
        finally{if(ticket===generation)squadSending=false;notify();}
        return;
      }
      if(name==='configure'){
        const sequence=++settingsSeq;
        pendingSettings.set(sequence,payload);
        if(model)model={...model,config:{...model.config,...payload}};
        for(const [key,value] of Object.entries(payload))if(boundHost)globalThis.SailorCityAutomationPanel?.preview(boundHost,key,value);
        settingsWrites=settingsWrites.catch(()=>{}).then(async()=>{
          try{const fresh=await call(name,{...payload,accountId:owner});pendingSettings.delete(sequence);if(ticket===generation){model=withPendingSettings(fresh);for(const key of Object.keys(payload))if(boundHost)globalThis.SailorCityAutomationPanel?.preview(boundHost,key,model.config[key]);}}
          catch(e){pendingSettings.delete(sequence);error=e.message;}finally{notify();}
        });
        return settingsWrites;
      }
      if(busy)return;busy=true;activeCommandMode=name==='run'?payload.mode:'';error='';notify();
      try{const fresh=await call(name,{...payload,accountId:owner});if(ticket===generation)model=withPendingSettings(fresh);loaded=true;}
      catch(e){error=e.message;}finally{busy=false;activeCommandMode='';notify();}
    }
    if(globalThis.chrome?.storage?.onChanged)chrome.storage.onChanged.addListener((changes,area)=>{
      if(area!=='local')return;
      const active=changes['sailorm-city-current-account']?.newValue;
      if(active&&model?.owner&&Number(active)!==Number(model.owner)){model=null;loaded=false;loading=false;generation++;squadSending=false;squadRequestAt=0;clearTimeout(squadFeedbackTimer);pendingSettings.clear();selectedBanner=0;showSummonReceipt=false;expanded.clear();inventoryView={query:'',rank:'all',assignment:'all',sort:'power',page:1};load(false);return;}
      if(!model?.owner)return;
      const change=changes[`sailorm-city-cards:${model.owner}`];if(change?.newValue){const before=viewSignature(model);model=withPendingSettings({...model,...change.newValue});syncLoading();if(before!==viewSignature(model))notify(true);}
    });
    const btn=(mode,text)=>{
      const squad=mode==='squad',working=squad&&(squadSending||squadRequestAt>0||model?.squadRun?.status==='queued'||(model?.status==='running'&&model?.runMode==='squad')),result=squad?model?.squadRun:null;
      const verified=result?.status==='complete'&&Array.isArray(result.result?.selected)&&result.result.selected.every((id,index)=>String(model?.snapshot?.squad?.slot_ids?.[index])===String(id));
      const success=verified&&Date.now()<Number(result.finishedAt||0)+2000;
      const label=squad?(working?'Подбор...':success?'Отряд подобран!':'Подбор отряда'):text;
      const hint=working?(['queued','loading','selecting'].includes(result?.status)?result.message:'Проверяю состав отряда'):result?.status==='complete'&&!verified?'Состав изменился после проверки. Запустите подбор снова.':result?.message||'';
      return `<button data-cc-run="${mode}" ${squad?`class="cc-squad-action" data-state="${working?'running':success?'complete':['error','interrupted'].includes(result?.status)?'error':'idle'}" aria-busy="${working}" title="${esc(hint)}"`:''} ${!squad&&(busy||model?.status==='running')?'disabled':''}>${esc(mode==='workers'?'Подобрать лучших работников':label)}</button>`;
    };
    function workersSummary(snapshot){
      return `<div class="cc-grid">${[['archive','Архив'],['laboratory','Лаборатория']].map(([source,title])=>{
        const data=snapshot[source],slots=arr(data?.slots||data?.workers);
        return box(title, snapshot.errors?.[source]?'<p class="cc-muted">Данные не обновлены. Подбор приостановлен до успешной проверки.</p>':slots.filter(slot=>slot.state==='available').map(slot=>{
          const id=Number(slot.inventory_card_id??slot.card?.id),value=source==='archive'?`${format(slot.hourly_yield)} / ч`:`+${format(slot.bonus_pp)} п.п.`;
          return row(`Место ${slot.position}`,id?`Карта #${id} · ${value}`:'Свободно');
        }).join('')||'<p class="cc-muted">Нет открытых рабочих мест.</p>');
      }).join('')}</div>`;
    }
    const box=(title,body)=>`<section class="cc-box"><h3>${esc(title)}</h3>${body}</section>`;
    const row=(title,detail,action='')=>`<div class="cc-item cc-row cc-between"><div><b>${esc(title)}</b><p class="cc-muted">${esc(detail)}</p></div>${action}</div>`;
    const fold=(id,title,body,meta='')=>`<details class="cc-fold" data-cc-detail="${id}" ${expanded.get(id)?'open':''}><summary><span class="cc-fold-label">${esc(title)}</span>${meta?`<small class="cc-fold-meta">${esc(meta)}</small>`:''}${Layout.icon('chevron')}</summary><div class="cc-fold-body">${body}</div></details>`;
    function setting(key,label,min,max){return `<label><span>${esc(label)}</span><input type="number" data-cc-setting="${key}" min="${min}" max="${max}" value="${esc(model?.config?.[key])}"></label>`;}
    function select(key,label,options){return `<label><span>${esc(label)}</span><select data-cc-setting="${key}">${options.map(([v,l])=>`<option value="${esc(v)}" ${String(model?.config?.[key])===String(v)?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;}
    function render(){
      const s=model?.snapshot||{},cfg=model?.config||{},running=model?.status==='running',updating=loading||model?.dataLoading;
      const header=`<section class="cc-toolbar"><div class="cc-account"><span class="cc-mark">${Layout.icon('city')}</span><div><b>${esc(model?.username||'Город карт')}</b><small>${model?.owner?'ID '+model.owner:'ReManga'}${s.at?' · обновлено '+time(s.at):''}</small></div></div><div class="cc-toolbar-actions"><span class="cc-status" data-state="${running?'running':cfg.enabled?'auto':'off'}" ${model?.nextAt?`title="Следующий запуск: ${esc(time(model.nextAt))}"`:''}>${running?'Выполняется':cfg.enabled?'Авто включено':'Авто выключено'}</span><button class="cc-icon-button" data-cc-command="refresh" aria-label="Обновить данные" title="Обновить данные" ${updating||busy?'disabled':''}>${Layout.icon('refresh')}</button>${btn('all','Запустить').replace('<button ','<button class="cc-primary" title="Собрать награды и выполнить включённые действия" ')}<button class="cc-stop" data-cc-command="stop" ${!running&&!cfg.enabled?'disabled':''}>Стоп</button><a class="cc-icon-button" href="https://remanga.org/city-cards" target="_blank" rel="noopener noreferrer" aria-label="Открыть событие на сайте" title="Открыть событие на сайте">${Layout.icon('external')}</a></div></section>`;
      let body='';
      if(!model)body=box('Подключение',`<p>${error?esc(error):'Загружаю состояние текущего аккаунта…'}</p>`);
      else if(!s.joined&&updating)body=box('Загрузка события','<p>Подключаю аккаунт. Данные появятся по мере загрузки.</p>');
      else if(s.joined===false)body=box('Вступление в событие','<p>Этот аккаунт ещё не вступил в City Cards.</p><button class="cc-primary" data-cc-command="join">Начать игру</button>');
      else if(tab==='overview'){
        body=`<div class="cc-grid">${[['Энергия',`${format(s.profile?.energy_current)} / ${format(s.profile?.energy_max)}`],['Серебро',format(s.balances?.balance)],['Сила отряда',format(s.squad?.squad_power)],['Пыль города',`${format(s.city?.dust?.stored)} / ${format(s.city?.dust?.storage_cap)}`]].map(([t,v])=>`<div class="cc-box cc-stat"><small>${t}</small><b>${v}</b></div>`).join('')}</div>`;
        body+=box('Сегодня',`<div class="cc-overview-list">${row('Задания',`${arr(s.daily).filter(t=>t.is_claimed).length} / ${arr(s.daily).length} наград получено`,btn('collect','Забрать'))+row('Архив',`${format(s.archive?.stored)} накоплено · ${format(s.archive?.hourly_yield)} / ч`)+row('Лаборатория',s.laboratory?.current_operation?`До ${time(s.laboratory.current_operation.finishes_at)}`:'Нет активной операции')+row('Экспедиции',`${arr(s.expeditions?.slots).filter(x=>x.run).length} активных`)}</div>`);
        if(Object.keys(s.errors||{}).length)body+=box('Недоступные разделы',Object.entries(s.errors).map(([k,v])=>row(k,v)).join(''));
      }else if(tab==='collect')body=box('Награды и задания',`<div class="cc-row">${btn('collect','Собрать награды')}${btn('reading','Дочитать задания')}<small>Календарь · задания · архив · завершённые походы</small></div>${arr(s.daily).map(t=>row(t.name,`${t.progress} / ${t.target_value} · ${t.is_claimed?'получено':t.progress>=t.target_value?'можно забрать':'в процессе'} · сброс ${time(t.reset_at)}`,`<progress max="${Math.max(1,t.target_value)}" value="${Math.min(t.progress,t.target_value)}"></progress>`)).join('')}<small>Календарь проверяется после 02:00 МСК.</small>`);
      else if(tab==='city')body=box('Здания и работники',`<div class="cc-row">${btn('workers','Назначить работников')}${btn('upgrades','Улучшить здания')}${btn('dust','Загрузить пыль')}</div><div class="cc-building-grid">${arr(s.city?.buildings).map(b=>`<article class="cc-building" data-locked="${!b.is_unlocked}"><div class="cc-row cc-between"><b>${esc(buildings[b.building_type]||`Здание ${b.building_type}`)}</b><span class="cc-badge">${b.level} / ${b.level_cap}</span></div><progress value="${b.level}" max="${Math.max(1,b.level_cap)}"></progress><small>${b.is_unlocked?(b.next_level?'Улучшение: '+esc(arr(b.next_level.costs).map(costLabel).join(', ')):'Текущий предел уровня'):'Пока закрыто'}</small></article>`).join('')}</div>${fold('city-limits','Лимиты и условия',`<div class="cc-grid">${setting('silverReserve','Резерв серебра',0,1000000000)}${setting('maxUpgradeLevel','Предел уровня зданий',1,5)}</div><p class="cc-muted">Работники выбираются из свободных карт. Карты отряда сохраняются.</p>`,`Резерв ${format(cfg.silverReserve)} · до ур. ${cfg.maxUpgradeLevel}`)}`);
      else if(tab==='expeditions')body=box('Экспедиции',`<div class="cc-row">${btn('collect','Забрать вернувшиеся')}${btn('expeditions','Отправить отряды')}</div>${fold('expedition-settings','Параметры похода',`<div class="cc-grid">${setting('expeditionHours','Часов',1,24)}${setting('expeditionCards','Карт в отряде',1,5)}${setting('minExpeditionChance','Минимальный шанс, %',1,100)}${select('expeditionLocation','Локация',[['','Лучшая доступная'],...arr(s.expeditionLocations).filter(l=>l.is_unlocked).map(l=>[l.code,`${l.name} · ур. ${l.tier}`])])}</div><p class="cc-muted">Шанс и расход пыли проверяются на сервере. Карты отряда и занятые работники не используются.</p>`,`${cfg.expeditionHours} ч · ${cfg.expeditionCards} карт · от ${cfg.minExpeditionChance}%`)}${arr(s.expeditions?.slots).map(slot=>row(`Отряд ${slot.position}`,slot.run?`${slot.run.location_name} · ${slot.run.phase} · до ${time(slot.run.returns_at)} · очередь ${arr(slot.queue).length}/${slot.queue_capacity}`:slot.is_unlocked?`Свободен · наград ${arr(slot.uncollected).length}`:'Закрыт уровнем здания',`<div class="cc-row">${slot.run?.phase==='scouting'?`<button data-cc-exp-control="recall" data-position="${slot.position}">Вернуть</button>`:''}${arr(slot.queue).length?`<button data-cc-exp-control="unqueue" data-position="${slot.position}">Убрать очередь</button>`:''}</div>`)).join('')}`);
      else if(tab==='laboratory')body=box('Лаборатория',`<div class="cc-row">${btn('collect','Забрать результат')}${btn('laboratory','Запустить рецепт')}</div>${select('laboratoryRecipe','Рецепт',arr(s.laboratory?.recipes).map(r=>[r.type,`${recipeLabel(r.type)} · ${r.silver_cost} серебра · ${r.chance_pct}%`]))}${fold('laboratory-recipes','Доступность рецептов',arr(s.laboratory?.recipes).map(r=>row(recipeLabel(r.type),r.is_available?`Доступен · ${r.duration_seconds} сек.`:`Недоступен: ${reason(r.block_reason)}`)).join(''),`${arr(s.laboratory?.recipes).filter(r=>r.is_available).length} доступно`)}`);
      else if(tab==='battles')body=box('Отряд и бои',`<div class="cc-row">${btn('squad','Подобрать отряд')}${btn('raids','Библиотека миров')}${btn('pvp','Бой PvP')}${btn('catacombs','Катакомбы')}</div><p class="cc-muted">Сила ${format(s.squad?.squad_power)} · PvP через ${format(s.profile?.pvp_cooldown_seconds)} сек. · катакомбы ${s.catacombs?.unlocked?'открыты':'закрыты'}</p>${fold('battle-settings','Параметры боёв',`<div class="cc-grid">${select('raidMode','Режим PvE',[['safe','Надёжный шанс'],['max','С риском']])}${setting('energyReserve','Резерв энергии',0,10000)}${setting('maxRaids','Рейдов за цикл',1,30)}${setting('catacombStars','Звёзд катакомб',1,5)}${setting('maxCatacombs','Походов за цикл',1,10)}</div><label class="cc-check"><input type="checkbox" data-cc-setting="skipMiniGames" ${cfg.skipMiniGames?'checked':''}> Пропускать мини-игры штатным завершением</label>`,`${cfg.raidMode==='safe'?'Надёжный':'Максимальный'} · резерв ${cfg.energyReserve}`)}${fold('battle-items','Зелья и свитки',`<div class="cc-row">${btn('potions','Использовать зелье')}${btn('scrolls','Применить свитки')}</div><small>Действия расходуют подходящие предметы из инвентаря.</small>`)}`);
      else if(tab==='inventory')body=box('Карты',`${fold('enhance-settings','Заточка карт',`<div class="cc-grid">${setting('minEnhanceChance','Минимальный шанс, %',1,100)}${setting('maxEnhances','Заточек за цикл',1,10)}</div><div class="cc-row">${btn('enhance','Точить подходящие')}<small>Учитываются шанс и резерв серебра.</small></div>`,`От ${cfg.minEnhanceChance}% · до ${cfg.maxEnhances} за цикл`)}${!s.cards&&updating?'<p>Загружаю коллекцию карт…</p>':globalThis.SailorCityInventoryView?.render(arr(s.cards),inventoryView,busy||running,{filtersOpen:expanded.get('inventory-filters')===true,openActions:expanded})||'<p>Обновите расширение: модуль списка карт не загрузился.</p>'}`);
      else if(tab==='market')body=box('Аукцион',`<div class="cc-row">${btn('renewLots','Продлить свои лоты')}<a href="https://remanga.org/city-cards/marketplace" target="_blank" rel="noopener noreferrer">На сайт ↗</a></div>${fold('market-sell','Продать карту','<small>Выставляется выбранная свободная карта. Продление учитывает комиссию и резерв серебра.</small><form data-cc-sell class="cc-grid"><label><span>ID вашей карты</span><input name="id" type="number" min="1" required></label><label><span>Цена в серебре</span><input name="price" type="number" min="1" required></label><button type="submit">Выставить карту</button></form>')}${arr(s.myLots).map(l=>row(`Лот ${l.id}`,`${l.price??'—'} серебра · ${l.status||l.state||''} · до ${time(l.expires_at)}`)).join('')||'<small>Своих лотов нет.</small>'}`);
      else if(tab==='settings')body=globalThis.SailorCityAutomationPanel?.render(model,{setting,select,btn,recipeLabel})||'';
      else if(tab==='journal')body=box('Журнал City Cards',arr(model?.journal).slice(0,80).map(e=>`<div class="cc-item cc-log"><small>${time(e.time)}</small><p>${esc(e.message)}</p></div>`).join('')||'<p>Действий пока нет.</p>');
      else if(tab==='summon')body=globalThis.SailorCitySummonPanel?.render(model,{selected:selectedBanner,showReceipt:showSummonReceipt,receiptAfter:summonReceiptAfter,count:summonCount,resultLimit:summonResultLimit,openDetails:expanded,busy})||'';
      else if(tab==='equipment')body=box('Снаряжение',`<small>Выберите действие. Используются предметы текущего аккаунта.</small>${fold('equipment-card','Артефакт на карту','<form class="cc-grid" data-cc-equip="card"><label><span>ID карты</span><input name="id" type="number" min="1" required></label><label><span>Слот</span><select name="slot"><option value="attack">Атака</option><option value="defense">Защита</option><option value="soul">Душа</option></select></label><label><span>ID артефакта</span><input name="item" type="number" min="1" required></label><button type="submit">Установить артефакт</button></form>')}${fold('equipment-talisman','Талисман здания',`<form class="cc-grid" data-cc-equip="talisman"><label><span>Здание</span><select name="id">${Object.entries(buildings).map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select></label><label><span>ID талисмана</span><input name="item" type="number" min="1" required></label><button type="submit">Активировать талисман</button></form>`)}${fold('equipment-rune','Руны навыка','<form class="cc-grid" data-cc-rune><label><span>ID вашей карты</span><input name="id" type="number" min="1" required></label><label><span>Вид руны</span><select name="rune_kind"><option value="basic">Обычная</option><option value="advanced">Продвинутая</option></select></label><label><span>Цель, звёзд</span><input name="target_star" type="number" value="3" min="1" max="5" required></label><label><span>Максимум рун</span><input name="runes_limit" type="number" value="1" min="1" max="20" required></label><button type="submit">Применить с лимитом</button></form>')}`);
      if(model&&s.joined!==false&&tab==='laboratory')body+=fold('laboratory-selected','Рецепт с выбранным предметом','<small>Выбранный артефакт или EV-карты расходуются. Один ручной запуск.</small><form class="cc-grid" data-cc-lab><label><span>Рецепт</span><select name="type"><option value="forge_artifact">Перековать артефакт</option><option value="disassemble_artifact">Разобрать артефакт</option><option value="recraft_ev_cards">Пересоздать EV-карты</option></select></label><label><span>ID артефакта</span><input name="item" type="number" min="1"></label><label><span>ID свободных EV-карт через запятую</span><input name="cards" type="text"></label><button type="submit">Запустить один раз</button></form>');
      return `<div class="cc" data-cc-owner="${esc(model?.owner||'')}"><style>${styles}${Layout.styles}${globalThis.SailorCityAutomationPanel?.styles||''}${globalThis.SailorCitySummonPanel?.styles||''}.cc select{background-color:transparent}</style>${header}${Layout.navigation(tab)}${error?`<div class="cc-alert">${esc(error)}</div>`:''}${model?.pending?`<div class="cc-alert">Ожидает подтверждения: ${esc(model.pending.label)} <button data-cc-command="reconcile">Перепроверить сервер</button></div>`:''}${body}${tab==='city'?workersSummary(s):''}</div>`;
    }
    function bind(root){
      const host=root.querySelector('.cc');if(!host||boundHosts.has(host))return;boundHosts.add(host);boundHost=host;syncLoading();
      host.addEventListener('pointerdown',event=>{
        if(!event.target.closest('button,summary,input,select'))return;
        controlPointer=true;
        const doc=host.ownerDocument;
        const release=()=>{doc.removeEventListener('pointerup',release,true);doc.removeEventListener('pointercancel',release,true);controlPointer=false;if(pendingPaint){pendingPaint=false;setTimeout(notify,0);}};
        doc.addEventListener('pointerup',release,true);doc.addEventListener('pointercancel',release,true);
      });
      const repaintInventory=()=>{notify();requestAnimationFrame(()=>{const scroll=root.querySelector('.main-scroll');if(scroll)scroll.scrollTop=0;});};
      if(!loaded&&!loading)load(false);
      host.addEventListener('click',event=>{
        if(event.target.hasAttribute('data-cc-summon-backdrop')){selectedBanner=0;showSummonReceipt=false;notify();return;}
        const summary=event.target.closest('summary'),detail=summary?.parentElement;
        if(detail?.dataset.ccDetail){expanded.set(detail.dataset.ccDetail,!detail.open);return;}
        const el=event.target.closest('button');if(!el)return;
        if(el.dataset.ccAutoValue||el.dataset.ccAutoStep){
          const key=el.dataset.ccAutoValue||el.dataset.ccAutoStep,field=el.closest('[data-cc-auto-field]'),input=field?.querySelector('[data-cc-setting]');
          if(!input||el.disabled)return;
          const raw=el.dataset.ccAutoValue?el.dataset.value:Number(model.config[key])+Number(el.dataset.delta);
          const value=key==='raidMode'?raw:Math.max(Number(input.min||'-Infinity'),Math.min(Number(input.max||'Infinity'),Number(raw)));
          if(typeof value==='number'&&!Number.isFinite(value))return;
          command('configure',{[key]:value});
        }
        else if(el.dataset.ccSummonBanner){selectedBanner=Number(el.dataset.ccSummonBanner);showSummonReceipt=false;summonCount=1;notify();command('summon-details',{id:selectedBanner});}
        else if(el.hasAttribute('data-cc-summon-close')){selectedBanner=0;showSummonReceipt=false;notify();}
        else if(el.hasAttribute('data-cc-summon-last')){selectedBanner=model.summonReceipt?.bannerId||0;showSummonReceipt=true;summonReceiptAfter=0;summonResultLimit=80;notify();}
        else if(el.hasAttribute('data-cc-summon-pool')){showSummonReceipt=false;notify();command('summon-details',{id:selectedBanner});}
        else if(el.dataset.ccSummonPull){
          const count=el.dataset.ccSummonPull==='custom'?Number(host.querySelector('[data-cc-summon-count]')?.value):el.dataset.ccSummonPull==='all'?'all':Number(el.dataset.ccSummonPull);
          const banner=model.snapshot?.summonCatalog?.banners.find(b=>b.id===selectedBanner);
          showSummonReceipt=true;summonReceiptAfter=Date.now();summonResultLimit=80;notify();command('summon-open',{id:selectedBanner,count,maxPrice:banner?.price});
        }
        else if(el.dataset.ccAutoFold){const collapsed=new Set(model.config.automationCollapsed||[]),id=el.dataset.ccAutoFold;collapsed.has(id)?collapsed.delete(id):collapsed.add(id);command('configure',{automationCollapsed:[...collapsed]});notify();}
        else if(el.hasAttribute('data-cc-summon-dust'))command('summon-dust',{receiptId:model.summonReceipt?.id});
        else if(el.hasAttribute('data-cc-summon-more')){summonResultLimit+=80;notify();}
        else if(el.hasAttribute('data-cc-summon-auto'))command('configure',{summonBanner:selectedBanner});
        else if(el.hasAttribute('data-cc-dust-clear'))changeDust(p=>({...p,matrix:{}}));
        else if(el.dataset.ccDustRank)changeDust(p=>{const rank=el.dataset.ccDustRank,on=![1,2,3,4,5].every(star=>p.matrix[rank]?.[star]);p.matrix[rank]=Object.fromEntries([1,2,3,4,5].map(star=>[star,on]));return p;});
        else if(el.dataset.ccInvPage){inventoryView.page=Number(el.dataset.ccInvPage);repaintInventory();}
        else if(el.hasAttribute('data-cc-inv-reset')){inventoryView={query:'',rank:'all',assignment:'all',sort:'power',page:1};repaintInventory();}
        else if(el.dataset.ccGroup){const group=Layout.groups.find(group=>group.id===el.dataset.ccGroup);if(group){tab=groupTabs[group.id]||group.tabs[0][0];notify();load(false);}}
        else if(el.dataset.ccTab){tab=el.dataset.ccTab;groupTabs[Layout.groupFor(tab).id]=tab;notify();load(false);}
        else if(el.dataset.ccRun)command('run',{mode:el.dataset.ccRun});
        else if(el.dataset.ccExpControl)command('expedition-control',{kind:el.dataset.ccExpControl,position:Number(el.dataset.position)});
        else if(el.dataset.ccCommand){if(el.dataset.ccCommand==='refresh')load(true);else command(el.dataset.ccCommand);}
        else if(el.dataset.ccCard)command('card',{id:Number(el.dataset.ccCard),kind:el.dataset.kind,rune_kind:'basic'});
      });
      host.addEventListener('change',event=>{const el=event.target;if(!el.dataset.ccSetting)return;const value=el.type==='checkbox'?el.checked:['number','range'].includes(el.type)?Number(el.value):el.value;command('configure',{[el.dataset.ccSetting]:value});});
      host.addEventListener('change',event=>{
        const el=event.target;
        if(el.hasAttribute('data-cc-dust-enabled'))changeDust(p=>({...p,enabled:el.checked}));
        else if(el.dataset.ccDustCell)changeDust(p=>{const [rank,star]=el.dataset.ccDustCell.split(':');(p.matrix[rank]||={})[star]=el.checked;return p;});
      });
      host.addEventListener('input',event=>{
        const el=event.target;
        if(el.dataset.ccSetting&&el.closest('[data-cc-auto-field]'))globalThis.SailorCityAutomationPanel?.preview(host,el.dataset.ccSetting,el.value);
        if(el.hasAttribute('data-cc-summon-count')){
          summonCount=Number(el.value);const out=host.querySelector('[data-cc-summon-quote]'),button=host.querySelector('[data-cc-summon-pull="custom"]');
          try{const b=model.snapshot.summonCatalog.banners.find(x=>x.id===selectedBanner),plan=Summon.plan(b,summonCount,model.snapshot.summonCatalog.balance);if(out)out.textContent=plan.cost?format(plan.cost)+' серебра':'Без доплаты';if(button)button.disabled=model.status==='running';}
          catch(error){if(out)out.textContent=error.message;if(button)button.disabled=true;}
        }
      });
      host.addEventListener('keydown',event=>{
        const modal=host.querySelector('.cc-summon-modal');if(!modal)return;
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();selectedBanner=0;showSummonReceipt=false;notify();return;}
        if(event.key==='Tab'){const nodes=[...modal.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary')].filter(n=>n.getClientRects().length);const first=nodes[0],last=nodes.at(-1),active=root.activeElement;if(event.shiftKey&&active===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&active===last){event.preventDefault();first?.focus();}}
      });
      const modal=host.querySelector('.cc-summon-modal');if(modal&&!root.activeElement?.closest('.cc-summon-modal'))modal.querySelector('[data-cc-summon-close]')?.focus({preventScroll:true});
      host.addEventListener('focusout',event=>{if(['INPUT','SELECT','TEXTAREA'].includes(event.target.tagName)||event.target.closest('.cc-auto-field'))setTimeout(()=>{if(!editing(root))notify();},0);});
      host.querySelectorAll('[data-cc-detail]').forEach(el=>el.addEventListener('toggle',()=>{if(el.isConnected)expanded.set(el.dataset.ccDetail,el.open);}));
      host.querySelector('[data-cc-inv-search]')?.addEventListener('submit',event=>{event.preventDefault();inventoryView.query=event.currentTarget.elements.query.value;inventoryView.page=1;root.activeElement?.blur();repaintInventory();});
      host.querySelectorAll('[data-cc-inv-setting]').forEach(el=>el.addEventListener('change',()=>{inventoryView[el.dataset.ccInvSetting]=el.value;inventoryView.page=1;el.blur();repaintInventory();}));
      globalThis.SailorCityInventoryView?.bindMedia(host);
      globalThis.SailorCitySummonPanel?.bindMedia(host);
      host.querySelector('[data-cc-sell]')?.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;command('sell',{id:Number(form.elements.id.value),price:Number(form.elements.price.value)});});
      host.querySelectorAll('[data-cc-equip]').forEach(form=>form.addEventListener('submit',event=>{event.preventDefault();command('equip',{kind:form.dataset.ccEquip,id:Number(form.elements.id.value),slot:form.elements.slot?.value,item:Number(form.elements.item.value)});}));
      host.querySelector('[data-cc-lab]')?.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;command('laboratory-selected',{type:form.elements.type.value,item:Number(form.elements.item.value),cards:form.elements.cards.value});});
      host.querySelector('[data-cc-rune]')?.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;command('rune',{id:Number(form.elements.id.value),rune_kind:form.elements.rune_kind.value,target_star:Number(form.elements.target_star.value),runes_limit:Number(form.elements.runes_limit.value)});});
    }
    return {render,bind,load,isEditing:editing};
  }
  globalThis.SailorCityPanel={create};
})();
