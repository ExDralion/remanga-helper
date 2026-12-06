/* Account-scoped data health. Reading this state never polls the site. */
(() => {
  const key = owner => `sailorm-city-cards:${owner}`;
  const threshold = value => [3,5,10].includes(Number(value)) ? Number(value) : 3;
  function update(saved,owner,successes=[],failures={},now=Date.now()) {
    const previous=saved?.owner===owner?saved:{},checks={...previous.checks};
    for(const name of successes)checks[name]={failures:0,successAt:now};
    for(const [name,message] of Object.entries(failures))checks[name]={...checks[name],failures:Math.min(100,(Number(checks[name]?.failures)||0)+1),failedAt:now,message:String(message).slice(0,500)};
    return {owner,checks,updatedAt:now,lastSuccessAt:successes.length?now:previous.lastSuccessAt||0};
  }
  function status(record,limit=3,now=Date.now()) {
    if(record?.snapshot?.joined===false)return {state:'unknown',text:'Город карт: событие недоступно для текущего аккаунта.'};
    const health=record?.dataHealth;
    if(!health||health.owner!==record.owner)return {state:'unknown',text:'Город карт: данные ещё не проверены.'};
    const failures=Object.values(health.checks||{}).filter(c=>c.failures>0),failed=failures.find(c=>c.failures>=threshold(limit));
    if(failed)return {state:'error',text:`Город карт: данные не получены после ${failed.failures} попыток. ${failed.message}`};
    if(failures.length)return {state:'warning',text:`Город карт: временный сбой данных, ожидается повторная проверка (${Math.max(...failures.map(c=>c.failures))}/${threshold(limit)}).`};
    if(!health.lastSuccessAt)return {state:'unknown',text:'Город карт: ожидаю ответ сервера.'};
    if(now-health.lastSuccessAt>300000)return {state:'unknown',text:'Город карт: нет свежей проверки данных за последние 5 минут.'};
    if(record.dataLoading&&!record.snapshot?.at)return {state:'unknown',text:'Город карт: получаю первые данные.'};
    return {state:'ok',text:'Город карт: данные получаются, ошибок загрузки нет.'};
  }
  function createIndicator({getRoot,getSettings,getRoute,storage=chrome.storage.local,events=chrome.storage.onChanged}={}) {
    let owner=0,record=null,generation=0,transportFailures=0,transportMessage='';
    function paint() {
      const node=getRoot()?.querySelector('[data-city-health]');if(!node)return;
      const settings=getSettings()||{};let view=status(record,settings.cityHealthFailureThreshold);
      if(transportFailures>=threshold(settings.cityHealthFailureThreshold))view={state:'error',text:`Город карт: не удалось получить данные расширения после ${transportFailures} попыток. ${transportMessage}`};
      else if(transportFailures&&view.state!=='error')view={state:'warning',text:'Город карт: временно нет ответа расширения, ожидается повторная проверка.'};
      node.hidden=Boolean(settings.hideCityDataHealth||(settings.cityHealthOnlyInCity&&getRoute()!=='city'));
      node.dataset.state=view.state;node.title=view.text;node.setAttribute('aria-label',view.text);node.dataset.uiTooltip=view.text;
    }
    async function account(id) {
      owner=Number(id)||0;record=null;transportFailures=0;transportMessage='';const ticket=++generation;paint();
      if(!owner)return;
      const values=await storage.get(key(owner));if(ticket!==generation)return;
      const next=values[key(owner)];record=next?.owner===owner?next:null;paint();
    }
    events?.addListener((changes,area)=>{
      if(area!=='local')return;
      if(changes['sailorm-city-current-account']){account(changes['sailorm-city-current-account'].newValue).catch(()=>{});return;}
      if(owner&&changes[key(owner)]){generation++;const next=changes[key(owner)].newValue;record=next?.owner===owner?next:null;paint();}
    });
    storage.get('sailorm-city-current-account').then(values=>{if(!generation)return account(values['sailorm-city-current-account']);}).catch(()=>{});
    const timer=setInterval(paint,30000);timer?.unref?.();
    return {paint,report:(id,error)=>{if(Number(id)!==owner||!owner)return;transportFailures=error?transportFailures+1:0;transportMessage=error?String(error):'';paint();},markup:()=>'<button type="button" class="ui-data-health" data-city-health data-state="unknown" aria-label="Город карт: данные ещё не проверены."><i aria-hidden="true"></i></button>'};
  }
  const api={update,status,threshold,createIndicator};globalThis.SailorCityDataHealth=api;
  if(typeof module!=='undefined')module.exports=api;
})();
