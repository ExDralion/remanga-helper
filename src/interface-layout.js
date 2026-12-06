/* Local presentation only: never starts tasks or sends account mutations. */
(() => {
  const KEY = 'rh-interface-layout-v1';
  const TAB_CONTAINERS = '.section-tabs,.settings-tabs,.sub-tabs,.inv-cards-tabs,.cc-nav,.cc-groups,.cc-subnav,[role="tablist"]';
  const HELP_PARAGRAPHS = '.section-head > div > p,.smbp-settings-card > p';
  const HELP_LABELS = 'label.check,label.cc-check';
  const HELP_HINTS = '.field > small,.field > p,.inv-hint,.cards-hint';
  const ENHANCE_TARGETS = `select,img:not([decoding]),video[autoplay],${TAB_CONTAINERS},${HELP_PARAGRAPHS},${HELP_LABELS},${HELP_HINTS},[data-ui-sort-item]`;
  const GENERATED_CONTROLS = '.ui-help,.ui-tab-grip,.ui-inner-tools,.ui-select-trigger,.ui-tooltip,.ui-popover';
  function within(scope, selector) {
    const nodes = [...scope.querySelectorAll(selector)];
    if (scope.matches?.(selector)) nodes.unshift(scope);
    return nodes;
  }
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function normalizeOrder(saved, keys) {
    const valid = new Set(keys);
    return [...new Set([...(Array.isArray(saved) ? saved : []), ...keys])].filter(key => valid.has(key));
  }
  function moveOrder(keys, key, direction) {
    const next = [...keys], index = next.indexOf(key);
    const target = typeof direction === 'number' ? index + direction : next.indexOf(direction);
    if (index < 0 || target < 0 || target >= next.length) return next;
    next.splice(index, 1); next.splice(target, 0, key);
    return next;
  }
  const arrows = (scope, key) => `<span class="ui-reorder" aria-label="Изменить порядок">
    <button type="button" data-ui-move="-1" data-ui-scope="${escape(scope)}" data-ui-key="${escape(key)}" aria-label="Переместить выше" title="Переместить выше">↑</button>
    <button type="button" data-ui-move="1" data-ui-scope="${escape(scope)}" data-ui-key="${escape(key)}" aria-label="Переместить ниже" title="Переместить ниже">↓</button></span>`;
  function create({ onChange = () => {}, getRoute = () => '', storage = globalThis.chrome?.storage?.local, initialCollapsed = false } = {}) {
    let prefs = { collapsed: initialCollapsed, orders: {} }, editing = false, root, observer, scheduled = false;
    let menu = null, tooltip = null, dragging = null, serial = Promise.resolve(), lastDrag = 0, sequence = 0;
    const scopes = new Map();
    const pendingEnhancements = new Set();
    const animatedMedia = new Map();
    let mediaObserver = null;
    function syncMedia(video, visible) {
      if (visible && !document.hidden && video.isConnected) video.play()?.catch(() => {});
      else video.pause();
    }
    function syncMediaVisibility() {
      for (const [video, visible] of animatedMedia) syncMedia(video, visible);
    }
    function trackMedia(video) {
      if (!globalThis.IntersectionObserver || animatedMedia.has(video)) return;
      if (!mediaObserver) {
        mediaObserver = new IntersectionObserver(entries => {
          for (const entry of entries) {
            if (!animatedMedia.has(entry.target)) continue;
            animatedMedia.set(entry.target, entry.isIntersecting);
            syncMedia(entry.target, entry.isIntersecting);
          }
        });
        document.addEventListener('visibilitychange', syncMediaVisibility);
      }
      animatedMedia.set(video, false);
      video.pause();
      mediaObserver.observe(video);
    }
    function releaseMedia(node) {
      for (const video of within(node, 'video[autoplay]')) {
        if (!animatedMedia.has(video) || (video.isConnected && video.getRootNode() === root)) continue;
        mediaObserver.unobserve(video);
        animatedMedia.delete(video);
        video.pause();
      }
    }
    const persist = () => { const value = structuredClone(prefs); serial = serial.catch(() => {}).then(() => storage?.set({ [KEY]: value })); };
    const ready = Promise.resolve(storage?.get(KEY)).then(data => {
      const saved = data?.[KEY];
      if (saved && typeof saved === 'object') prefs = { collapsed: typeof saved.collapsed === 'boolean' ? saved.collapsed : initialCollapsed,
        orders: saved.orders && typeof saved.orders === 'object' && !Array.isArray(saved.orders) ? saved.orders : {} };
      onChange();
    }).catch(() => {});
    function ordered(scope, items, key = item => item.id) {
      const keys = items.map(key); scopes.set(scope, keys);
      const order = normalizeOrder(prefs.orders[scope], keys);
      const byKey = new Map(items.map(item => [key(item), item]));
      return order.map(id => byKey.get(id));
    }
    function reorder(scope, key, direction) {
      const keys = normalizeOrder(prefs.orders[scope], scopes.get(scope) || []);
      prefs.orders[scope] = moveOrder(keys, key, direction); persist(); closeFloating();
      if (scope.startsWith('inner:')) enhance(); else onChange();
    }
    function palette(element) {
      const style = getComputedStyle(root.querySelector('.shell'));
      element.style.colorScheme = style.colorScheme;
      for (const name of ['--ui-bg', '--ui-surface', '--ui-surface-2', '--ui-text', '--ui-muted', '--ui-line', '--ui-accent', '--ui-soft']) element.style.setProperty(name, style.getPropertyValue(name));
    }
    function place(element, anchor, width, intrinsic = false) {
      const box = anchor.getBoundingClientRect();
      const available = Math.max(120, innerWidth - 16);
      if (intrinsic) {
        element.style.width = 'max-content';
        element.style.maxWidth = `${Math.min(width || 290, available)}px`;
      } else element.style.width = `${Math.min(width || Math.max(240, box.width), available)}px`;
      element.style.maxHeight = `${Math.min(370, innerHeight - 24)}px`;
      const h = element.getBoundingClientRect().height, w = element.getBoundingClientRect().width;
      element.style.left = `${Math.max(8, Math.min(box.left, innerWidth - w - 8))}px`;
      element.style.top = `${Math.max(8, box.bottom + h + 8 <= innerHeight ? box.bottom + 7 : Math.min(innerHeight - h - 8, box.top - h - 7))}px`;
    }
    function closeTooltip() { if (tooltip) { tooltip.anchor?.removeAttribute('aria-describedby'); tooltip.element.remove(); tooltip = null; } }
    function closeMenu(focus = false) {
      if (!menu) return;
      const old = menu; menu = null; old.element.remove(); old.trigger.setAttribute('aria-expanded', 'false');
      if (focus && old.trigger.isConnected) old.trigger.focus({ preventScroll: true });
    }
    function closeFloating() { closeTooltip(); closeMenu(); }
    function showTooltip(anchor, text) {
      if (!text || menu || dragging) return;
      if (tooltip?.anchor === anchor) return;
      closeTooltip();
      const element = document.createElement('div'); element.className = 'ui-tooltip'; element.id = `rh-help-${++sequence}`;
      element.setAttribute('role', 'tooltip'); element.textContent = text; palette(element); root.append(element);
      anchor.setAttribute('aria-describedby', element.id); tooltip = { element, anchor }; place(element, anchor, 290, true);
    }
    function syncSelect(select) {
      const wrapper = select.parentElement;
      if (!wrapper?.classList.contains('ui-select')) return;
      const trigger = wrapper.querySelector('.ui-select-trigger'), label = trigger.querySelector('.ui-select-label');
      const text = select.selectedOptions[0]?.textContent || 'Выбрать';
      if (label.textContent !== text) label.textContent = text;
      if (trigger.disabled !== select.disabled) trigger.disabled = select.disabled;
      trigger.setAttribute('aria-label', select.getAttribute('aria-label') || select.closest('label')?.querySelector('span')?.textContent?.trim() || text);
    }
    function enhanceSelect(select) {
      if (select.multiple || select.size > 1) return;
      if (select.dataset.uiEnhanced) { syncSelect(select); return; }
      const wrapper = document.createElement('span'); wrapper.className = 'ui-select';
      select.before(wrapper); wrapper.append(select); select.dataset.uiEnhanced = 'true'; select.tabIndex = -1;
      select.setAttribute('aria-hidden', 'true');
      const trigger = document.createElement('button'); trigger.type = 'button'; trigger.className = 'ui-select-trigger';
      trigger.setAttribute('role', 'combobox'); trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false');
      trigger.innerHTML = '<span class="ui-select-label"></span><svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 8 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      wrapper.append(trigger); select.addEventListener('change', () => syncSelect(select));
      trigger.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (menu?.select === select) closeMenu(true); else openSelect(select, trigger); });
      trigger.addEventListener('keydown', event => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); openSelect(select, trigger, true); }
      });
      syncSelect(select);
    }
    function openSelect(select, trigger, focusOption = false) {
      if (select.disabled) return;
      closeFloating();
      const element = document.createElement('div'); element.className = 'ui-popover'; element.id = `rh-options-${++sequence}`;
      palette(element);
      const list = document.createElement('div'); list.className = 'ui-options'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', trigger.getAttribute('aria-label'));
      let search;
      if (select.options.length > 7) {
        search = document.createElement('input'); search.type = 'search'; search.className = 'ui-option-search'; search.placeholder = 'Найти вариант…'; search.setAttribute('aria-label', 'Поиск вариантов'); element.append(search);
      }
      element.append(list); root.append(element); menu = { element, select, trigger, list };
      trigger.setAttribute('aria-controls', element.id); trigger.setAttribute('aria-expanded', 'true');
      const paint = () => {
        list.replaceChildren(); let count = 0, lastGroup = '';
        const query = String(search?.value || '').toLocaleLowerCase();
        [...select.options].forEach((option, index) => {
          if (option.hidden || (query && !option.textContent.toLocaleLowerCase().includes(query))) return;
          const group = option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : '';
          if (group && group !== lastGroup) { const label = document.createElement('div'); label.className = 'ui-option-group'; label.textContent = group; list.append(label); lastGroup = group; }
          const button = document.createElement('button'); button.type = 'button'; button.className = 'ui-option'; button.setAttribute('role', 'option');
          button.setAttribute('aria-selected', String(option.selected)); button.disabled = option.disabled || option.parentElement.disabled === true;
          const text = document.createElement('span'); text.textContent = option.textContent;
          const check = document.createElement('span'); check.className = 'ui-option-check'; check.setAttribute('aria-hidden', 'true'); check.textContent = option.selected ? '✓' : '';
          button.append(text, check);
          button.addEventListener('click', event => {
            event.preventDefault(); event.stopPropagation();
            if (select.disabled || button.disabled || !select.isConnected) return;
            select.selectedIndex = index; closeMenu(); syncSelect(select);
            select.dispatchEvent(new Event('input', { bubbles: true })); select.dispatchEvent(new Event('change', { bubbles: true }));
            if (trigger.isConnected) trigger.focus({ preventScroll: true });
          });
          list.append(button); count++;
        });
        if (!count) { const empty = document.createElement('div'); empty.className = 'ui-option-empty'; empty.textContent = 'Ничего не найдено'; list.append(empty); }
      };
      paint(); search?.addEventListener('input', paint);
      element.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(true); return; }
        if (event.key === 'Tab') { closeMenu(); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...list.querySelectorAll('button:not(:disabled)')]; if (!buttons.length) return;
        const index = buttons.indexOf(root.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : event.key === 'ArrowDown' ? (index + 1) % buttons.length : (index - 1 + buttons.length) % buttons.length;
        buttons[next].focus(); buttons[next].scrollIntoView({ block: 'nearest' });
      });
      place(element, trigger);
      if (focusOption || !search) (list.querySelector('[aria-selected="true"]:not(:disabled)') || list.querySelector('button:not(:disabled)'))?.focus();
      else search.focus();
    }
    function helpButton(text) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'ui-help'; button.textContent = '?';
      button.dataset.uiHelp = text; button.setAttribute('aria-label', 'Пояснение: ' + text); return button;
    }
    function enhanceHelp(scope) {
      for (const paragraph of within(scope, HELP_PARAGRAPHS)) {
        if (paragraph.dataset.uiDescription || paragraph.textContent.length < 65 || /останов|подтверж|ошиб|не удалось|готовност|осталось|\d+\s*\/\s*\d+/i.test(paragraph.textContent)) continue;
        const title = paragraph.parentElement.querySelector('h3,h4'); if (!title) continue;
        title.append(helpButton(paragraph.textContent.trim())); paragraph.dataset.uiDescription = 'true';
      }
      for (const label of within(scope, HELP_LABELS)) {
        if (label.dataset.uiCompact) continue;
        const nodes = [...label.childNodes].filter(node => node.nodeType === 3);
        const text = nodes.map(node => node.textContent).join(' ').trim(), split = text.indexOf(' — ');
        if (split < 0 || text.length < 65) continue;
        nodes.forEach(node => node.remove()); const name = document.createElement('span'); name.textContent = text.slice(0, split);
        label.append(name, helpButton(text.slice(split + 3))); label.dataset.uiCompact = 'true';
      }
      for (const hint of within(scope, HELP_HINTS)) {
        if (hint.dataset.uiDescription || hint.textContent.length < 75 || hint.querySelector('button,input,a') || /ошиб|не удалось|осталось|подтверж/i.test(hint.textContent)) continue;
        const title = hint.parentElement.querySelector('.section-head h3,.field > span,h3'); if (!title) continue;
        title.append(helpButton(hint.textContent.trim())); hint.dataset.uiDescription = 'true';
      }
    }
    const TAB_ATTRS = ['data-bp-sub', 'data-settings-sub', 'data-inv-sub', 'data-inv-cards', 'data-cards-sub', 'data-packs-sub', 'data-visual-sub', 'data-theme-group', 'data-cc-tab', 'data-cc-view', 'data-tab', 'data-action'];
    function enhanceTabs() {
      const containers = [...root.querySelectorAll(TAB_CONTAINERS)].filter(el => !el.closest('.sidebar'));
      containers.forEach((container, index) => {
        const buttons = [...container.children].filter(el => el.tagName === 'BUTTON'); if (buttons.length < 2) return;
        const context = container.classList.contains('cc-subnav') ? container.closest('.cc-navigation')?.querySelector('[data-cc-group].on')?.dataset.ccGroup : '';
        const scope = `inner:${getRoute()}:${container.className.split(' ')[0]}:${context || container.getAttribute('aria-label') || index}`;
        const keyed = buttons.map((button, i) => {
          button.dataset.uiStableKey ||= Object.entries(button.dataset).filter(([key]) => !key.startsWith('ui')).map(([key, value]) => `${key}:${value}`).join('|')
            || TAB_ATTRS.map(name => button.hasAttribute(name) ? `${name}:${button.getAttribute(name)}` : '').find(Boolean) || button.textContent.trim() || String(i);
          return { button, id: button.dataset.uiStableKey };
        });
        const sorted = ordered(scope, keyed);
        if (sorted.some((item, i) => item.button !== buttons[i])) sorted.forEach(item => container.append(item.button));
        for (const { button, id } of keyed) {
          button.dataset.uiSortItem = 'true'; button.dataset.uiScope = scope; button.dataset.uiKey = id; button.draggable = editing;
          if (!button.querySelector('.ui-tab-grip')) { const grip = document.createElement('span'); grip.className = 'ui-tab-grip'; grip.textContent = '⠿'; grip.setAttribute('aria-hidden', 'true'); button.prepend(grip); }
          button.title ||= 'Порядок: Alt + стрелка вверх или вниз';
        }
        let tools = container.querySelector(':scope > .ui-inner-tools');
        const selected = keyed.find(({ button }) => button.classList.contains('active') || button.classList.contains('on') || button.getAttribute('aria-selected') === 'true') || keyed[0];
        if (!keyed.some(item => item.id === container.dataset.uiOrderTarget)) delete container.dataset.uiOrderTarget;
        if (!tools) {
          tools = document.createElement('span'); tools.className = 'ui-inner-tools';
          tools.innerHTML = arrows(scope, selected.id); container.append(tools);
        }
        for (const control of tools.querySelectorAll('[data-ui-move]')) {
          control.dataset.uiScope = scope;
          control.dataset.uiKey = container.dataset.uiOrderTarget || selected.id;
          control.setAttribute('aria-label', control.dataset.uiMove === '-1' ? 'Переместить выбранную подвкладку левее' : 'Переместить выбранную подвкладку правее');
        }
        if (container.lastElementChild !== tools) container.append(tools);
      });
    }
    function enhance(scope = root) {
      if (!root) return;
      if (menu && !menu.trigger.isConnected) closeMenu();
      if (tooltip && !tooltip.anchor.isConnected) closeTooltip();
      for (const select of within(scope, 'select')) enhanceSelect(select);
      for (const image of within(scope, 'img:not([decoding])')) image.decoding = 'async';
      for (const video of within(scope, 'video[autoplay]')) trackMedia(video);
      enhanceHelp(scope);
      if (scope === root || scope.closest?.(TAB_CONTAINERS) || scope.querySelector(TAB_CONTAINERS)) enhanceTabs();
      for (const item of within(scope, '[data-ui-sort-item]')) item.draggable = editing;
    }
    function bind(shadow) {
      if (root === shadow) { enhance(); return; }
      root = shadow;
      root.addEventListener('click', event => {
        const move = event.target.closest('[data-ui-move]');
        if (move) { event.preventDefault(); event.stopImmediatePropagation(); reorder(move.dataset.uiScope, move.dataset.uiKey, Number(move.dataset.uiMove)); return; }
        if (Date.now() - lastDrag < 180 && event.target.closest('[data-ui-sort-item]')) { event.preventDefault(); event.stopImmediatePropagation(); return; }
        const help = event.target.closest('[data-ui-help]');
        if (help) { event.preventDefault(); event.stopPropagation(); showTooltip(help, help.dataset.uiHelp); return; }
        if (menu && !event.composedPath().includes(menu.element) && !event.composedPath().includes(menu.trigger)) closeMenu();
      }, true);
      root.addEventListener('pointerover', event => { const el = event.target.closest('[data-ui-help],[data-ui-tooltip]'); if (el) showTooltip(el, el.dataset.uiHelp || el.dataset.uiTooltip); });
      root.addEventListener('pointerout', event => { if (tooltip && !tooltip.anchor.contains(event.relatedTarget)) closeTooltip(); });
      root.addEventListener('focusin', event => {
        const el = event.target.closest('[data-ui-help]'); if (el) showTooltip(el, el.dataset.uiHelp);
        const item = event.target.closest('button[data-ui-sort-item]');
        if (item && item.dataset.uiScope.startsWith('inner:')) {
          item.parentElement.dataset.uiOrderTarget = item.dataset.uiKey;
          item.parentElement.querySelectorAll('.ui-inner-tools [data-ui-move]').forEach(control => { control.dataset.uiKey = item.dataset.uiKey; });
        }
      });
      root.addEventListener('focusout', () => closeTooltip());
      root.addEventListener('keydown', event => {
        if (event.key === 'Escape') { closeFloating(); return; }
        const item = event.target.closest('[data-ui-sort-item]');
        if (item && event.altKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault(); event.stopImmediatePropagation(); reorder(item.dataset.uiScope, item.dataset.uiKey, ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1);
          root.querySelector(`[data-ui-sort-item][data-ui-scope="${CSS.escape(item.dataset.uiScope)}"][data-ui-key="${CSS.escape(item.dataset.uiKey)}"] button,button[data-ui-sort-item][data-ui-key="${CSS.escape(item.dataset.uiKey)}"]`)?.focus();
        }
      }, true);
      root.addEventListener('dragstart', event => {
        const item = event.target.closest('[data-ui-sort-item]');
        if (!editing || !item) return;
        closeFloating(); dragging = { key: item.dataset.uiKey, scope: item.dataset.uiScope, element: item };
        event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.dataset.uiKey); item.classList.add('ui-dragging');
      });
      root.addEventListener('dragover', event => {
        const item = event.target.closest('[data-ui-sort-item]');
        if (!dragging || !item || item.dataset.uiScope !== dragging.scope) return;
        event.preventDefault(); event.dataTransfer.dropEffect = 'move';
        root.querySelectorAll('.ui-drop-target').forEach(el => el.classList.remove('ui-drop-target')); item.classList.add('ui-drop-target');
        const scroll = root.querySelector('.sidebar-scroll'); if (scroll && item.closest('.sidebar')) { const box = scroll.getBoundingClientRect(); if (event.clientY < box.top + 45) scroll.scrollTop -= 15; if (event.clientY > box.bottom - 45) scroll.scrollTop += 15; }
      });
      root.addEventListener('drop', event => {
        const item = event.target.closest('[data-ui-sort-item]'); if (!dragging || !item || item.dataset.uiScope !== dragging.scope) return;
        event.preventDefault(); const old = dragging; dragging = null; lastDrag = Date.now(); reorder(old.scope, old.key, item.dataset.uiKey);
      });
      root.addEventListener('dragend', () => { dragging = null; lastDrag = Date.now(); root.querySelectorAll('.ui-dragging,.ui-drop-target').forEach(el => el.classList.remove('ui-dragging', 'ui-drop-target')); });
      root.addEventListener('scroll', () => { if (!menu) closeTooltip(); }, true);
      const scroll = globalThis.ReMangaPanelScroll?.create(root);
      const runEnhance = () => {
        scheduled = false;
        const changed = [...pendingEnhancements].filter(node => node.isConnected);
        pendingEnhancements.clear();
        for (const node of changed) {
          if (!changed.some(parent => parent !== node && parent.contains(node))) enhance(node);
        }
      };
      observer = new MutationObserver(records => {
        for (const record of records) {
          for (const node of record.removedNodes || []) if (node.nodeType === 1) releaseMedia(node);
          const select = record.target.closest?.('select');
          if (select) { pendingEnhancements.add(select); continue; }
          if (record.type === 'attributes') continue;
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1 || node.matches(GENERATED_CONTROLS) || node.closest('.ui-popover,.ui-tooltip')) continue;
            if (node.matches(ENHANCE_TARGETS) || node.querySelector(ENHANCE_TARGETS)) pendingEnhancements.add(node);
            // Buttons inserted into an existing tab bar and help text inserted
            // into a field need their local container, never the whole panel.
            const container = record.target.closest?.(`${TAB_CONTAINERS},.section-head > div,.field,${HELP_LABELS}`);
            if (container) pendingEnhancements.add(container);
          }
          if (record.removedNodes.length && record.target.matches?.(TAB_CONTAINERS)) pendingEnhancements.add(record.target);
        }
        if (!pendingEnhancements.size || scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          if (!scroll?.defer(runEnhance, 'interface-enhance')) runEnhance();
        });
      });
      observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
      enhance();
    }
    return { ready, ordered, reorder, arrows, bind, enhance, closeFloating,
      get collapsed() { return prefs.collapsed; }, get editing() { return editing; },
      setCollapsed(value) { prefs.collapsed = Boolean(value); persist(); closeFloating(); onChange(); },
      toggleEditing() { editing = !editing; closeFloating(); onChange(); },
      resetOrder() { prefs.orders = {}; persist(); closeFloating(); onChange(); },
      isInteracting: () => Boolean(menu || dragging || tooltip),
      flush: () => serial,
      destroy() {
        observer?.disconnect(); pendingEnhancements.clear(); closeFloating();
        mediaObserver?.disconnect();
        if (mediaObserver) document.removeEventListener('visibilitychange', syncMediaVisibility);
        for (const video of animatedMedia.keys()) video.pause();
        animatedMedia.clear();
      }
    };
  }
  globalThis.ReMangaInterface = { KEY, normalizeOrder, moveOrder, create };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaInterface;
})();
