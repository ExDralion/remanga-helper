// Generated from src/ by npm run build. Version 1.5.72. Do not edit this bundle.
/* Source: guild-early-hide.js */
// Preserve the native React tree and its media. The custom view lives outside
// that tree; CSS reserves its height in the original page layout.
(() => {
  let host = null, source = null, dir = '', frame = 0, alignFrame = 0, resize = null, observer = null;
  let enabled = true, pending = false, pendingTimer = 0, loading = null, route = location.pathname, suppressed = '';
  const hintKey = 'sailorm-guild-on-page';
  try { enabled = localStorage.getItem(hintKey) !== 'off'; } catch (_) {}
  const aboutDir = () => location.pathname.match(/^\/guild\/([^/?#]+)(?:\/(?:about|posts))?\/?$/i)?.[1] || null;
  const contentRoot = () => document.querySelector('main > .cs-layout-root');
  function ensureStyle() {
    if (document.getElementById('rh-guild-hide-style')) return;
    const style = document.createElement('style');
    style.id = 'rh-guild-hide-style';
    style.textContent = `html.rh-guild-pending main > .cs-layout-root{visibility:hidden!important}
      html.rh-guild-hidden{overflow-anchor:none!important}
      html.rh-guild-hidden main > [data-rh-guild-source]{
      visibility:hidden!important;overflow:hidden!important;
      height:var(--rh-guild-height)!important;min-height:var(--rh-guild-height)!important;
      max-height:var(--rh-guild-height)!important;flex:none!important;box-sizing:border-box!important}
      #rh-guild-host{position:absolute;display:block;box-sizing:border-box;z-index:3}
      #rh-guild-loading{position:absolute;box-sizing:border-box;z-index:3;pointer-events:none;color:#a7b8cd;font:500 13px/1.5 system-ui,sans-serif}
      #rh-guild-loading .rhgl-shell{max-width:1148px;margin:12px auto;padding:24px;border:1px solid #2b323e;border-radius:16px;background:#171b22}
      #rh-guild-loading .rhgl-head{display:flex;gap:16px;align-items:center;margin-bottom:24px}
      #rh-guild-loading .rhgl-avatar{width:72px;height:72px;border-radius:16px;background:#26303f;flex:none}
      #rh-guild-loading .rhgl-lines{flex:1}#rh-guild-loading .rhgl-line{height:12px;border-radius:5px;background:#26303f;margin:10px 0;max-width:380px}
      #rh-guild-loading .rhgl-grid{display:grid;grid-template-columns:2fr 1fr;gap:24px;height:170px}
      #rh-guild-loading .rhgl-grid>i{border-radius:10px;background:#202934}
      #rh-guild-loading p{margin:0;font:inherit}#rh-guild-loading [role=status]{margin-bottom:14px}
      @media(max-width:600px){#rh-guild-loading .rhgl-shell{margin:8px;padding:18px}#rh-guild-loading .rhgl-grid{grid-template-columns:1fr}}`;
    (document.head || document.documentElement).appendChild(style);
  }
  function stopPending() {
    pending = false; clearTimeout(pendingTimer); pendingTimer = 0;
    document.documentElement.classList.remove('rh-guild-pending');
    loading?.remove(); loading = null;
  }
  function paintPending() {
    if (!pending) return;
    const root = contentRoot();
    if (!root) { loading?.remove(); loading = null; return; }
    if (!loading) {
      loading = document.createElement('div'); loading.id = 'rh-guild-loading';
      loading.innerHTML = '<div class="rhgl-shell"><p role="status" aria-live="polite">Загружаю гильдию…</p><div class="rhgl-head"><i class="rhgl-avatar"></i><div class="rhgl-lines"><div class="rhgl-line"></div><div class="rhgl-line" style="width:48%"></div></div></div><div class="rhgl-grid" aria-hidden="true"><i></i><i></i></div></div>';
      document.documentElement.appendChild(loading);
    }
    const r = root.getBoundingClientRect();
    const css = `left:${r.left + scrollX}px;top:${r.top + scrollY}px;width:${r.width}px;`;
    if (loading.style.cssText !== css) loading.style.cssText = css;
  }
  function prepare() {
    if (!document.documentElement) return;
    if (route !== location.pathname) { route = location.pathname; suppressed = ''; stopPending(); }
    if (!enabled || !aboutDir() || suppressed === route || host) { if (!enabled || !aboutDir()) stopPending(); return; }
    if (!pending) {
      pending = true; ensureStyle(); document.documentElement.classList.add('rh-guild-pending');
      pendingTimer = setTimeout(() => { suppressed = route; stopPending(); }, 12000);
    }
    paintPending();
  }
  function setEnabled(value) {
    enabled = value !== false;
    try { localStorage.setItem(hintKey, enabled ? 'on' : 'off'); } catch (_) {}
    if (!enabled) clear(); else { suppressed = ''; prepare(); }
  }
  function clear() {
    suppressed = location.pathname; stopPending();
    cancelAnimationFrame(frame); frame = 0;
    cancelAnimationFrame(alignFrame); alignFrame = 0;
    resize?.disconnect(); resize = null;
    observer?.disconnect(); observer = null;
    source?.removeAttribute('data-rh-guild-source'); source = null;
    document.documentElement.classList.remove('rh-guild-hidden');
    document.documentElement.style.removeProperty('--rh-guild-height');
    host?.remove(); host = null; dir = '';
    document.getElementById('rh-guild-loader')?.remove();
  }
  function sync() {
    frame = 0;
    if (!host) return;
    const root = contentRoot();
    if (aboutDir() !== dir || !host.isConnected || !root) { clear(); return; }
    if (source !== root) {
      source?.removeAttribute('data-rh-guild-source');
      if (source) resize?.unobserve(source);
      source = root; source.setAttribute('data-rh-guild-source', '');
      resize?.observe(source);
    }
    const rect = source.getBoundingClientRect();
    const set = (node, prop, value) => { if (node.style.getPropertyValue(prop) !== value) node.style.setProperty(prop, value); };
    set(host, 'left', `${rect.left + scrollX}px`);
    set(host, 'top', `${rect.top + scrollY}px`);
    set(host, 'width', `${rect.width}px`);
    set(document.documentElement, '--rh-guild-height', `${Math.ceil(host.getBoundingClientRect().height)}px`);
    document.documentElement.classList.add('rh-guild-hidden');
  }
  function schedule() { if (host && !frame) frame = requestAnimationFrame(sync); }
  function mount(nextHost, nextDir) {
    if (aboutDir() !== nextDir || !contentRoot()) return false;
    if (host?.isConnected && dir === nextDir && source?.isConnected) {
      // A tab, sort or account-detail refresh must not briefly expand the native
      // page: that expansion used to move the browser's scroll anchor.
      const previous = host, x = scrollX, y = scrollY;
      const positions = new Map([...previous.shadowRoot?.querySelectorAll('[data-guild-scroll]') || []].map(el => [el.dataset.guildScroll, el.scrollTop]));
      const drafts = new Map([...previous.shadowRoot?.querySelectorAll('[data-guild-draft]') || []].map(el => [el.dataset.guildDraft, el.value]));
      const active = previous.shadowRoot?.activeElement;
      const focus = active?.dataset.guildDraft ? {key:active.dataset.guildDraft, start:active.selectionStart, end:active.selectionEnd} : null;
      nextHost.style.cssText = previous.style.cssText;
      resize?.unobserve(previous); host = nextHost;
      previous.replaceWith(host); resize?.observe(host);
      for (const el of host.shadowRoot?.querySelectorAll('[data-guild-scroll]') || []) el.scrollTop = positions.get(el.dataset.guildScroll) || 0;
      for (const el of host.shadowRoot?.querySelectorAll('[data-guild-draft]') || []) if (drafts.has(el.dataset.guildDraft)) el.value = drafts.get(el.dataset.guildDraft);
      if (focus) for (const el of host.shadowRoot?.querySelectorAll('[data-guild-draft]') || []) if (el.dataset.guildDraft === focus.key) {
        el.focus({preventScroll:true}); el.setSelectionRange(focus.start, focus.end);
      }
      sync(); window.scrollTo({left:x, top:y, behavior:'instant'});
      return true;
    }
    // Retain the early mask until the custom view has its measured position.
    const wasPending = pending;
    clear(); ensureStyle(); host = nextHost; dir = nextDir;
    if (wasPending) document.documentElement.classList.add('rh-guild-pending');
    // Append beside body, outside Next/React's page containers.
    document.documentElement.appendChild(host);
    resize = new ResizeObserver(schedule); resize.observe(host);
    observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList:true, subtree:true });
    sync();
    stopPending();
    // Start a newly opened guild at its header, even if native page/history
    // restoration retained an offset from the taller original layout.
    window.scrollTo({left:0, top:0, behavior:'instant'});
    alignFrame = requestAnimationFrame(() => {
      alignFrame = 0;
      if (host === nextHost && aboutDir() === nextDir) window.scrollTo({left:0, top:0, behavior:'instant'});
    });
    return !!host;
  }
  // Never override deliberate scrolling while the initial layout settles.
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(type, () => {
    cancelAnimationFrame(alignFrame); alignFrame = 0;
  }, {capture:true, passive:true});
  for (const type of ['popstate', 'pageshow', 'resize']) window.addEventListener(type, schedule);
  const earlyObserver = new MutationObserver(() => {
    if (host && (aboutDir() !== dir || !contentRoot())) sync();
    prepare();
  });
  earlyObserver.observe(document, {childList:true,subtree:true});
  for (const type of ['popstate','pageshow','resize']) window.addEventListener(type, prepare);
  if (globalThis.chrome?.storage) {
    chrome.storage.local.get('remanga-helper-state').then(value => setEnabled(value['remanga-helper-state']?.settings?.guildOnPage !== false)).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes['remanga-helper-state']) {
        const value = changes['remanga-helper-state'].newValue?.settings?.guildOnPage !== false;
        if (value !== enabled) setEnabled(value);
      }
    });
  }
  prepare();
  globalThis.SailorGuildPage = Object.freeze({ aboutDir, contentRoot, mount, sync, clear });
})();

;
/* Source: city-promo-blocker.js */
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

;