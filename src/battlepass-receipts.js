/* Confirmed Battlepass claim receipts. No account actions are performed here. */
(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const plain = value => String(value || '').replace(/<[^>]*>/g, '').trim();
  const labels = {lightning:'Молнии',decks:'Колоды',cards:'Карты',tickets:'Тикеты',customization:'Кастомизация',other:'Награда'};
  const symbols = {lightning:'ϟ',decks:'▱',cards:'♠',tickets:'▰',customization:'✦',other:'✧'};
  function group(rows) {
    const groups = new Map();
    let cosmeticIndex = 0;
    for (const reward of Array.isArray(rows) ? rows : []) {
      const type = Number(reward?.reward_type || 0), settings = reward?.reward_settings || {};
      let name = plain(reward?.reward_name || reward?.name || 'Награда'); const lowered = name.toLocaleLowerCase('ru-RU');
      const badge = type === 2 || Boolean(settings.badge_id || settings.badgeId || reward?.badge_id) || /бейдж|badge/.test(lowered);
      if (badge && settings.name) name = plain(settings.name);
      const cosmetic = badge || type === 5 || /рамк|фон профиля|тема|аватар|кастомизац|custom|profile background/.test(lowered);
      const category = cosmetic ? 'customization' : type === 7 || /молн|lightning/.test(lowered) ? 'lightning'
        : type === 8 || /колод|deck/.test(lowered) ? 'decks' : type === 1 || /тикет|ticket/.test(lowered) ? 'tickets'
        : type === 9 || /карт|card/.test(lowered) ? 'cards' : 'other';
      // A reward row id identifies the reward definition, not the item (300 and
      // 500 lightning have different ids). Item ids distinguish different decks/cards.
      const itemId = settings.item_id || settings.card_id || settings.deck_id || settings.badge_id || settings.badgeId || settings.id;
      const identity = category === 'lightning' ? '' : itemId || (['cards','decks','other'].includes(category) ? reward?.id || lowered : '');
      const lifetime = category === 'tickets' ? `:${settings.lifetime_days || ''}` : '';
      const key = cosmetic ? `cosmetic:${++cosmeticIndex}` : `${category}:${identity}${lifetime}`;
      const rawAmount = Number(settings.count ?? settings.amount ?? settings.quantity ?? 1);
      const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : 1;
      const image = [badge && settings.icon, reward?.reward_image, reward?.image, settings.icon, reward?.icon].find(v => typeof v === 'string' && v.trim()) || '';
      const current = groups.get(key);
      if (current) { current.amount += amount; if (!current.image) current.image = image; }
      else groups.set(key, {key,type,category,categoryName:labels[category],name:category === 'lightning' ? 'Молнии' : name,
        amount,image,cosmetic,badge,description:plain(reward?.reward_description || reward?.description || '')});
    }
    const order = Object.keys(labels);
    return [...groups.values()].sort((a,b) => order.indexOf(a.category) - order.indexOf(b.category));
  }
  function imageUrl(value) {
    if (!value) return '';
    try { const url = new URL(value, location.origin); return /^https?:$/.test(url.protocol) ? url.href : ''; } catch (_) { return ''; }
  }
  function art(item, large = false) {
    const url = imageUrl(item.image);
    return `<span class="art ${large ? 'large' : ''}" data-category="${item.category}"><span class="symbol" aria-hidden="true">${symbols[item.category]}</span>${url ? `<img src="${escape(url)}" alt="${escape(item.name)}">` : ''}</span>`;
  }
  let center;
  function createCenter() {
    const host = document.createElement('div'); host.id = 'rh-battlepass-reward-notice';
    host.setAttribute('popover','manual');
    const root = host.attachShadow({mode:'open'}); document.documentElement.append(host);
    root.innerHTML = `<style>
      :host{all:initial;position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;overflow:visible;background:transparent;pointer-events:none;z-index:2147483647;font-family:"Exo 2",Inter,system-ui,sans-serif;color:#f5f7fc;color-scheme:dark}:host::backdrop{background:transparent;pointer-events:none}*{box-sizing:border-box}button{font:inherit;color:inherit;cursor:pointer}button:focus-visible{outline:2px solid #9be3c1;outline-offset:3px}
      .stack{position:fixed;right:22px;bottom:24px;z-index:2147483201;display:flex;flex-direction:column;gap:10px;width:min(370px,calc(100vw - 28px));max-height:70vh;overflow:auto;padding:5px;scrollbar-width:thin;pointer-events:none}
      .toast{position:relative;display:flex;align-items:stretch;flex:none;border:1px solid #3d675b;border-radius:16px;background:linear-gradient(120deg,#18312b,#151e2c 80%);box-shadow:0 8px 28px #0005;pointer-events:auto;animation:arrive .22s ease-out}
      .toast:is(:hover,:focus-within){background:linear-gradient(#ffffff06,#ffffff06),linear-gradient(120deg,#18312b,#151e2c 80%)}
      .open{display:flex;align-items:center;gap:13px;flex:1;min-width:0;border:0;border-radius:16px;background:none;text-align:left;padding:14px 8px 14px 14px}.copy{min-width:0;flex:1}.copy small{display:block;color:#98baa9;font-size:10px;letter-spacing:.08em;text-transform:uppercase}.copy strong{display:block;margin:5px 0;font-size:14px;line-height:1.3;overflow-wrap:anywhere}.amount{font-size:17px;font-weight:800;color:#b7efcb}.received{font-size:11px;color:#a7b5c7}
      .close{align-self:flex-start;flex:none;width:28px;height:28px;margin:10px 10px 0 0;border:1px solid #ffffff20;border-radius:9px;background:#ffffff08;font-size:19px}.close:hover{background:#ffffff18}
      .art{position:relative;display:inline-grid;place-items:center;flex:0 0 52px;width:52px;height:58px;border-radius:12px;background:#ffffff08;overflow:hidden}.art img{position:relative;z-index:1;width:100%;height:100%;object-fit:contain}.symbol{position:absolute;color:#b7d5ff;font-size:30px}.art[data-category=lightning] .symbol{color:#ffc65e;font-size:42px}.art[data-category=customization] .symbol{color:#c3a3ff}.art.large{width:128px;height:144px;flex-basis:auto;border-radius:24px;margin:10px auto 18px;filter:drop-shadow(0 0 24px #bc99ff35)}
      .overlay{position:fixed;inset:0;z-index:2147483210;display:grid;place-items:center;padding:20px;background:#03070fc7;backdrop-filter:blur(8px);isolation:isolate;pointer-events:auto}.modal{position:relative;z-index:1;width:min(440px,100%);max-height:calc(100dvh - 40px);overflow:auto;padding:28px;border:1px solid #779b944f;border-radius:24px;background:radial-gradient(ellipse at top,#253849,#121b29 65%);box-shadow:0 30px 100px #0008;text-align:center;animation:arrive .25s ease-out;outline:none}.modal .close{position:absolute;right:0;top:0}.eyebrow{color:#a6d7c2;letter-spacing:.14em;text-transform:uppercase;font-size:10px;font-weight:700}.modal h2{font-size:25px;line-height:1.2;margin:10px 0 22px}.modal h3{font-size:21px;overflow-wrap:anywhere;margin:0 0 10px}.description{font-size:13px;line-height:1.6;color:#abbacf;overflow-wrap:anywhere}.context{font-size:11px;color:#8e9eb4;margin:16px 0}.done{padding:11px 24px;margin-top:15px;border:1px solid #a8d8bd70;border-radius:12px;background:#a8d8bd;color:#14251b;font-weight:800;min-width:150px}.modal .amount{display:block;font-size:26px}
      .fireworks{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0}.burst{position:absolute;width:1px;height:1px;left:var(--x);top:var(--y)}.spark{position:absolute;width:5px;height:5px;border-radius:50%;background:var(--color);box-shadow:0 0 12px var(--color);opacity:0;animation:firework 1.8s ease-out var(--delay) 2;--dx:calc(cos(var(--angle))*var(--distance));--dy:calc(sin(var(--angle))*var(--distance))}
      @keyframes firework{0%{opacity:0;transform:translate(0,0) scale(.3)}15%{opacity:1}75%{opacity:.9}100%{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.1)}}@keyframes arrive{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
      @media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important}.spark{opacity:.3;transform:translate(var(--dx),var(--dy))}}@media(max-width:520px){.stack{right:9px;bottom:12px;max-height:55vh}.modal{padding:26px 18px}.modal h2{font-size:23px}}
    </style><section class="stack" aria-label="Полученные награды" aria-live="polite" aria-relevant="additions text"></section>`;
    const stack = root.querySelector('.stack'), entries = new Map(), badgeQueue = [];
    function promote(raise = false) {
      if (typeof host.showPopover === 'function') {
        try {
          if (raise && host.matches(':popover-open')) host.hidePopover();
          if (!host.matches(':popover-open')) host.showPopover();
          return;
        } catch (_) {}
      }
      host.removeAttribute('popover');
      document.documentElement.append(host);
    }
    promote();
    let serial = 0, dialogEntry = null, returnFocus = null;
    root.addEventListener('error', event => { if (event.target.tagName === 'IMG') event.target.remove(); }, true);
    function cleanup() { if (!entries.size && !root.querySelector('.overlay') && !badgeQueue.length) { host.remove(); if (center?.host === host) center = null; } }
    function schedule(entry) { clearTimeout(entry.timer); if (dialogEntry === entry || entry.node.matches(':hover, :focus-within')) return; entry.timer = setTimeout(() => dismiss(entry),20000); }
    function dismiss(entry) { clearTimeout(entry.timer); entries.delete(entry.key); entry.node.remove(); cleanup(); }
    function fireworks() {
      return `<div class="fireworks" aria-hidden="true">${Array.from({length:8},(_,i) => `<span class="burst" style="--x:${[15,82,20,78,6,92,35,65][i]}%;--y:${[22,24,75,72,46,48,10,88][i]}%;--delay:${i*.16}s;--color:${['#8ae6c3','#c2a0ff','#ffd575'][i%3]};--distance:${90+i%3*35}px">${Array.from({length:12},(_,j) => `<i class="spark" style="--angle:${j*30}deg"></i>`).join('')}</span>`).join('')}</div>`;
    }
    function closeDialog() {
      root.querySelector('.overlay')?.remove(); const previous = dialogEntry; dialogEntry = null;
      if (previous && entries.has(previous.key)) schedule(previous);
      if (badgeQueue.length) openDialog(badgeQueue.shift(),true);
      else { if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true}); returnFocus = null; cleanup(); }
    }
    function openDialog(entry, celebrate = false) {
      const previous = dialogEntry;
      if (previous && previous !== entry && previous.item.badge) { clearTimeout(entry.timer); if (!badgeQueue.includes(entry)) badgeQueue.push(entry); return; }
      if (!returnFocus) returnFocus = root.activeElement || document.activeElement;
      root.querySelector('.overlay')?.remove(); dialogEntry = entry; clearTimeout(entry.timer);
      if (previous && previous !== entry && entries.has(previous.key)) schedule(previous);
      const item = entry.item, badge = celebrate && item.badge;
      const overlay = document.createElement('div'); overlay.className = 'overlay';
      overlay.innerHTML = `${badge ? fireworks() : ''}<section class="modal ${badge ? 'badge-celebration' : ''}" role="dialog" aria-modal="true" aria-labelledby="bp-receipt-heading" tabindex="-1"><button class="close" aria-label="Закрыть" type="button">×</button><span class="eyebrow">${badge ? 'Новый бейдж в коллекции' : escape(item.categoryName)}</span><h2 id="bp-receipt-heading">${badge ? 'Поздравляем!' : 'Награда получена'}</h2>${art(item,true)}<h3>${escape(item.name)}</h3>${item.cosmetic ? '' : `<b class="amount">× ${item.amount.toLocaleString('ru-RU')}</b>`}${item.description ? `<p class="description">${escape(item.description)}</p>` : ''}<p class="context">${escape(entry.title)}</p><button class="done" type="button">${badge ? 'Здорово!' : 'Готово'}</button></section>`;
      root.append(overlay);
      promote(true);
      overlay.addEventListener('click',event => { if (event.target === overlay || event.target.closest('.close,.done')) closeDialog(); });
      overlay.addEventListener('keydown',event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDialog(); }
        if (event.key === 'Tab') { const buttons = [...overlay.querySelectorAll('button')], active = root.activeElement; if (event.shiftKey && (!buttons.includes(active) || active === buttons[0])) { event.preventDefault(); buttons.at(-1).focus(); } else if (!event.shiftKey && (!buttons.includes(active) || active === buttons.at(-1))) { event.preventDefault(); buttons[0].focus(); } }
      });
      overlay.querySelector('.modal').focus({preventScroll:true});
    }
    function add(items,title) {
      for (const item of items) {
        const key = item.cosmetic ? `cosmetic:${++serial}` : item.key;
        let entry = entries.get(key);
        if (entry) {
          entry.item.amount += item.amount; entry.node.querySelector('.amount').textContent = `× ${entry.item.amount.toLocaleString('ru-RU')}`;
          if (dialogEntry === entry) root.querySelector('.modal .amount').textContent = `× ${entry.item.amount.toLocaleString('ru-RU')}`;
          schedule(entry); continue;
        }
        const node = document.createElement('article'); node.className = 'toast'; node.dataset.rewardCategory = item.category;
        node.innerHTML = `<button class="open" type="button" aria-label="${escape(`Посмотреть награду: ${item.name}`)}">${art(item)}<span class="copy"><small>${escape(item.categoryName)}</small><strong>${escape(item.name)}</strong>${item.cosmetic ? '<span class="received">Получено · посмотреть</span>' : `<span class="amount">× ${item.amount.toLocaleString('ru-RU')}</span>`}</span></button><button class="close" type="button" aria-label="${escape(`Закрыть: ${item.name}`)}">×</button>`;
        entry = {key,item:{...item},title,node,timer:null}; entries.set(key,entry); stack.append(node);
        node.querySelector('.open').addEventListener('click',() => openDialog(entry,item.badge));
        node.querySelector('.close').addEventListener('click',() => dismiss(entry));
        node.addEventListener('pointerenter',() => clearTimeout(entry.timer)); node.addEventListener('pointerleave',() => schedule(entry));
        node.addEventListener('focusin',() => clearTimeout(entry.timer)); node.addEventListener('focusout',() => setTimeout(() => schedule(entry),0));
        schedule(entry);
        if (item.badge) { if (dialogEntry) { clearTimeout(entry.timer); badgeQueue.push(entry); } else openDialog(entry,true); }
      }
    }
    return {host,add};
  }
  function show(rows,title = 'Награды батлпасса') {
    const items = group(rows); if (!items.length) return;
    if (!center?.host.isConnected) center = createCenter();
    center.add(items,title);
  }
  const api = {group,show}; globalThis.ReMangaBattlepassReceipts = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
