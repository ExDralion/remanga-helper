(() => {
  'use strict';
  const num=x=>Number.isFinite(Number(x))?Number(x):0;
  function archiveAt(state,now=Date.now()){
    const cfg=state.config||{},a=state.snapshot?.archive;
    if(!cfg.archiveAuto||!a||(num(a.hourly_yield)<=0&&num(a.stored)<=0))return null;
    const interval=Math.max(.25,Math.min(24,num(cfg.archiveIntervalHours)||1))*3600000;
    const observed=num(state.snapshot?.sectionsAt?.archive)||num(state.snapshot?.at)||now,last=num(state.archiveLastCollectedAt),base=Math.max(observed,last),stored=last>observed?0:num(a.stored);
    const due=last>0?last+interval:num(a.hourly_yield)>0?observed+Math.max(0,interval-stored/num(a.hourly_yield)*3600000):now;
    const full=num(a.hourly_yield)>0?base+Math.max(0,(num(a.storage_cap)-stored)/num(a.hourly_yield)*3600000):Infinity;
    return cfg.archiveOnFull!==false?Math.min(due,full):due;
  }
  function archiveDue(state,now=Date.now()){const at=archiveAt(state,now);return at!==null&&at<=now+1500;}
  const api={archiveAt,archiveDue};globalThis.SailorCityAutomation=api;if(typeof module!=='undefined')module.exports=api;
})();
