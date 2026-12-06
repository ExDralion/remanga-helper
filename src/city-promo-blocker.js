/* Only dismiss the City's announcement. Let the site's own close handler
   release its focus trap, backdrop and scroll lock. Never remove modal DOM. */
(() => {
  const KEY='remanga-helper-state',SETTING='hideCityPromoModal';
  function matches(dialog) {
    if(dialog.getAttribute('role')!=='dialog')return false;
    const labels=(dialog.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean);
    const title=labels.map(id=>dialog.ownerDocument.getElementById(id)?.textContent||'').join(' ')||dialog.querySelector('h2')?.textContent||'';
    const normalized=title.replace(/\s+/g,' ').toLocaleLowerCase('ru-RU');
    return /построй свой город/.test(normalized)&&/собери свой отряд/.test(normalized)
      &&Boolean(dialog.querySelector('.rounded-city-modal,img[src*="city-background."]'));
  }
  function create({doc=document,storage=chrome.storage.local,events=chrome.storage.onChanged}={}) {
    let enabled=false,revision=0,queued=false,failed=new WeakSet();
    const pending=new Map();
    function restore(dialog) {
      const entry=pending.get(dialog);if(!entry)return;
      clearTimeout(entry.timer);
      if(dialog.style.getPropertyValue('visibility')==='hidden'){
        if(entry.visibility)dialog.style.setProperty('visibility',entry.visibility,entry.priority);
        else dialog.style.removeProperty('visibility');
      }
      pending.delete(dialog);
    }
    function dismiss(dialog) {
      if(!enabled||!dialog.isConnected){restore(dialog);return;}
      const entry=pending.get(dialog)||{attempts:0,visibility:dialog.style.getPropertyValue('visibility'),priority:dialog.style.getPropertyPriority('visibility')};
      const buttons=[...dialog.querySelectorAll('button[aria-label="Закрыть"],button[aria-label="Close"]')].filter(node=>!node.disabled);
      const close=buttons.find(node=>node.getClientRects().length)||buttons[0];
      if(!close||entry.attempts>=3){if(entry.attempts>=3)failed.add(dialog);restore(dialog);return;}
      pending.set(dialog,entry);entry.attempts++;
      dialog.style.setProperty('visibility','hidden','important');
      close.click();
      // Allow React to commit the close/exit animation; do not leave an invisible
      // blocking dialog behind if the site's close contract changes.
      entry.timer=setTimeout(()=>{if(!dialog.isConnected||dialog.dataset.state==='closed')restore(dialog);else dismiss(dialog);},350);
    }
    function scan() {
      queued=false;if(!enabled)return;
      for(const dialog of doc.querySelectorAll('[role="dialog"]'))if(matches(dialog)&&!pending.has(dialog)&&!failed.has(dialog))dismiss(dialog);
    }
    const observer=new MutationObserver(()=>{if(!queued){queued=true;queueMicrotask(scan);}});
    function configure(value) {
      enabled=value===true;observer.disconnect();failed=new WeakSet();
      if(enabled){observer.observe(doc.documentElement,{childList:true,subtree:true});scan();}
      else for(const dialog of [...pending.keys()])restore(dialog);
    }
    events?.addListener((changes,area)=>{if(area==='local'&&changes[KEY]){const value=changes[KEY].newValue?.settings?.[SETTING]===true;revision++;if(value!==enabled)configure(value);}});
    const ready=storage.get(KEY).then(values=>{if(!revision)configure(values[KEY]?.settings?.[SETTING]);}).catch(()=>{});
    return {ready,get enabled(){return enabled;}};
  }
  const api={matches,create};globalThis.SailorCityPromoBlocker=api;
  if(typeof module!=='undefined')module.exports=api;
  if(globalThis.chrome?.storage?.local&&globalThis.document?.documentElement)api.instance=create();
})();
