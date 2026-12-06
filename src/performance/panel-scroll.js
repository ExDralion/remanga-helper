/* Keep browser scrolling native; defer only background DOM replacement until it settles. */
(() => {
  const controllers = new WeakMap();
  const SCROLL_AREAS = '.main-scroll,.sidebar-scroll,.modal,.cc-summon-overlay,.smbp-deck-overlay,.smbp-body,.ui-popover,.cardx-modal,.smbp-log-list,[data-scroll-key]';
  function create(root, { idleMs = 180 } = {}) {
    if (controllers.has(root)) return controllers.get(root);
    let lastScroll = -Infinity, timer = null;
    const pending = new Map();
    const cancel = (key = 'render') => {
      pending.delete(key);
      if (!pending.size) { clearTimeout(timer); timer = null; }
    };
    const drain = () => {
      timer = null;
      const wait = idleMs - (performance.now() - lastScroll);
      if (wait > 0) { timer = setTimeout(drain, wait); return; }
      const callbacks = [...pending.values()]; pending.clear();
      for (const callback of callbacks) callback();
    };
    const track = event => {
      const target = event.target;
      if (!target?.closest?.(SCROLL_AREAS)) return;
      lastScroll = performance.now();
    };
    for (const type of ['wheel', 'touchmove', 'scroll']) root.addEventListener(type, track, { capture: true, passive: true });
    const controller = {
      get active() { return performance.now() - lastScroll < idleMs; },
      defer(callback, key = 'render') {
        if (performance.now() - lastScroll >= idleMs) return false;
        pending.set(key, callback);
        if (timer === null) timer = setTimeout(drain, idleMs);
        return true;
      },
      cancel,
      destroy() {
        pending.clear(); clearTimeout(timer); timer = null;
        for (const type of ['wheel', 'touchmove', 'scroll']) root.removeEventListener(type, track, true);
        controllers.delete(root);
      }
    };
    controllers.set(root, controller);
    return controller;
  }
  globalThis.ReMangaPanelScroll = { create };
})();
