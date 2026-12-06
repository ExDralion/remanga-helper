/* Presentation for the sniper. Purchasing and scheduling remain in the worker. */
(() => {
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const number=value=>Number(value||0).toLocaleString('ru-RU');
  const active=target=>['armed','waiting','buying'].includes(target?.status);
  const help=text=>`<button type="button" class="ui-help" aria-label="Пояснение" data-ui-help="${esc(text)}">?</button>`;
  function card(deck,profile,{countdown,media,formatTime}) {
    const target=profile.targets?.[String(deck.shopItemId)],armed=active(target),history=deck.historyOnly,quantity=Number(target?.quantity||1),cost=Number(deck.cost||0);
    const start=Number(deck.startAt||target?.startAt||0),date=start?new Date(start).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'Дата не указана';
    const availableNow=!deck.notStarted && (!start || start<=Date.now());
    const state=history?'Куплено':armed?({armed:'В очереди',waiting:'Ожидание',buying:'Покупка'}[target.status]):availableNow?'В продаже':'Скоро';
    return `<article class="sniper-card ${armed?'is-armed':''} ${history?'is-history':''}" data-sniper-card="${deck.shopItemId}">
      <div class="sniper-cover">${deck.cover?`<img src="${esc(media(deck.cover))}" alt="${esc(deck.name)}" loading="lazy">`:'<span class="sniper-placeholder" aria-hidden="true">▱</span>'}${deck.newUntil>Date.now()?'<em>Новая</em>':''}</div>
      <div class="sniper-copy"><div class="sniper-title"><b>${esc(deck.name)}</b><span>${state}</span></div>
        <div class="sniper-facts"><b>${history?'Лимит ':''}${number(cost)} ⚡</b>${!history?`<span>Тираж ${deck.amount==null?'не указан':number(deck.amount)}</span>`:''}</div>
        <small class="sniper-release">${history?esc(formatTime(target?.completedAt)||''):esc(date)+' МСК'}</small>
        ${history?`<strong class="sniper-history-state">Куплено ×${number(target.purchased)}</strong>`:`<span class="sniper-countdown" ${availableNow?'':`data-sniper-countdown="${start}"`}>${availableNow?'В продаже':esc(countdown(start))}</span>`}
      </div>
      ${history?'':`<div class="sniper-purchase"><div class="sniper-quantity-row"><button type="button" data-sniper-step="-1" aria-label="Уменьшить количество">−</button><input type="number" min="1" max="50" value="${quantity}" data-sniper-qty aria-label="Количество колод"><button type="button" data-sniper-step="1" aria-label="Увеличить количество">+</button><output><span data-sniper-card-total>${number(quantity*cost)}</span> ⚡</output></div>
        <div class="sniper-quick">${[1,10,25,50].map(n=>`<button type="button" data-sniper-quick="${n}" class="${quantity===n?'active':''}">×${n}</button>`).join('')}</div>
        <div class="sniper-card-actions"><button type="button" class="primary" data-sniper-prepare="${deck.shopItemId}">${armed?'Сохранить':'В очередь'}</button>${armed?`<button type="button" data-sniper-disable="${deck.shopItemId}" aria-label="Снять ${esc(deck.name)} с очереди">Снять</button>`:''}</div>
      </div>`}</article>`;
  }
  function render({profile,mode='plan',busy=false,message='',countdown,media,formatTime}) {
    const view=ReMangaDeckSniperPolicy.view(profile),targets=Object.values(profile.targets||{}).filter(active),rows=mode==='purchased'?view.purchased:view.catalog;
    const cost=targets.reduce((sum,t)=>sum+t.quantity*t.maxUnitCost,0),quantity=targets.reduce((sum,t)=>sum+t.quantity,0);
    const logs=(profile.logs||[]).slice(0,40);
    return `<section class="panel-card sniper-head"><div class="section-head"><h3>Снайп колод ${help('Выберите количество и нажмите «В очередь». Покупка запланируется сразу, без второго подтверждения. Лимитная колода, уже поступившая в продажу, будет куплена при ближайшей проверке очереди, если автопокупка включена. Автопокупка выполняется при включённом переключателе, пока браузер и профиль работают. Перед расходом сервер повторно проверяет наличие и цену. Неопределённый результат покупки блокирует повтор.')}</h3><div class="sniper-head-actions"><button type="button" data-action="sniper-refresh" ${busy?'disabled':''}>${busy?'Обновляю…':'Обновить'}</button><button type="button" data-action="sniper-check" ${busy?'disabled':''}>Проверить очередь</button></div></div>
      <div class="sniper-control-row"><label class="mswitch ${profile.enabled?'on':''}"><input type="checkbox" data-sniper-master ${profile.enabled?'checked':''}><span class="mswitch-track" aria-hidden="true"></span><span>Автопокупка</span></label><div class="sniper-metrics"><span><b>${targets.length}</b> в очереди</span><span><b>${quantity}</b> колод</span><span><b>${number(cost)} ⚡</b> бюджет</span></div></div>
      ${message?`<p class="sniper-message" role="status">${esc(message)}</p>`:''}
    </section><nav class="sniper-view-tabs" aria-label="Список колод"><button type="button" data-sniper-view="plan" class="${mode==='plan'?'active':''}">Лимитные и будущие <span>${view.catalog.length}</span></button><button type="button" data-sniper-view="purchased" class="${mode==='purchased'?'active':''}">Купленные <span>${view.purchased.length}</span></button></nav>
    <section class="sniper-list">${rows.length?`<div class="sniper-grid">${rows.map(deck=>card(deck,profile,{countdown,media,formatTime})).join('')}</div>`:`<div class="sniper-empty"><b>${mode==='purchased'?'Покупок пока нет':busy?'Загружаю колоды…':'Лимитных и будущих колод нет'}</b></div>`}</section>
    ${view.attention.length?`<details class="sniper-attention"><summary>Требуют проверки · ${view.attention.length}</summary>${view.attention.map(t=>`<div><b>${esc(t.name)}</b><span>${esc(t.status==='uncertain'?'Результат покупки не подтверждён. Проверьте инвентарь.':'Доступность колоды пока не подтверждена сервером.')}</span>${t.status!=='uncertain'?`<button type="button" data-sniper-disable="${t.shopItemId}">Снять</button>`:''}</div>`).join('')}</details>`:''}
    <details class="sniper-log"><summary>Журнал ${help('Здесь находятся результаты проверок, отменённые заявки, ошибки и история операций. Отменённые заявки не возвращаются в список предстоящих колод.')}</summary>${profile.status?`<p>${esc(profile.status)}</p>`:''}${logs.map(row=>`<p><time>${esc(formatTime(row.time)||'—')}</time><span>${esc(row.message)}</span></p>`).join('')||'<p>Журнал пока пуст.</p>'}</details>`;
  }
  globalThis.ReMangaDeckSniperView={render,card};
})();
