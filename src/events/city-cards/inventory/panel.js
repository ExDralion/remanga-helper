(() => {
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rank=card=>String(card.rank||'').replace(/^rank_/i,'').toUpperCase();
  const number=value=>Number.isFinite(Number(value))?Number(value):0;
  const plain=value=>String(value||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  function mediaUrl(raw) {
    if(!raw)return '';
    try{raw=String(raw);const url=new URL(raw.startsWith('/')||/^[a-z][a-z0-9+.-]*:/i.test(raw)?raw:'/media/'+raw,'https://remanga.org');return url.protocol==='https:'?url.href:'';}catch{return '';}
  }
  function select(cards,view={}) {
    const query=String(view.query||'').trim().toLocaleLowerCase('ru-RU');
    const filtered=cards.filter(card=>(!query||`${card.id} ${card.card_id} ${plain(card.name)} ${card.skill?.name||''}`.toLocaleLowerCase('ru-RU').includes(query))
      &&(!view.rank||view.rank==='all'||rank(card)===view.rank)
      &&(!view.assignment||view.assignment==='all'||(view.assignment==='broken'?card.is_broken:card.assignment===view.assignment)));
    filtered.sort((a,b)=>view.sort==='id'?number(b.id)-number(a.id):view.sort==='enhancement'?number(b.enhancement)-number(a.enhancement)||number(b.final_power??b.power)-number(a.final_power??a.power):number(b.final_power??b.power)-number(a.final_power??a.power)||number(b.id)-number(a.id));
    const size=40,pages=Math.max(1,Math.ceil(filtered.length/size)),page=Math.min(pages,Math.max(1,Math.trunc(number(view.page))||1));
    return {items:filtered.slice((page-1)*size,page*size),total:cards.length,filtered:filtered.length,page,pages,size};
  }
  function media(card) {
    const url=mediaUrl(card.cover?.mid||card.cover?.high),poster=mediaUrl(card.cover?.preview);
    if(!url)return `<span class="cc-card-fallback">${esc(rank(card))}</span>`;
    const node=/\.(webm|mp4)(?:[?#]|$)/i.test(url)?`<video class="cc-card-image" muted playsinline preload="metadata" ${poster?`poster="${esc(poster)}"`:''} src="${esc(url)}"></video>`:`<img class="cc-card-image" loading="lazy" src="${esc(url)}" alt="">`;
    return `<span class="cc-card-media"><span class="cc-card-fallback">${esc(rank(card))}</span>${node}</span>`;
  }
  function render(cards,view,busy,display={}) {
    const result=select(cards,view),ranks=[...new Set(cards.map(rank))].sort((a,b)=>{const order=['S','A','B','C','D','E','F','EV','RE'];return order.indexOf(a)-order.indexOf(b);});
    const options=(key,values)=>values.map(([value,label])=>`<option value="${esc(value)}" ${String(view[key]||'all')===value?'selected':''}>${esc(label)}</option>`).join('');
    const pager=()=>`<div class="cc-row cc-between"><small>Страница ${result.page} / ${result.pages} · показано ${result.items.length} из ${result.filtered}</small><div class="cc-row"><button data-cc-inv-page="1" ${result.page===1?'disabled':''}>«</button><button data-cc-inv-page="${result.page-1}" ${result.page===1?'disabled':''}>Назад</button><button data-cc-inv-page="${result.page+1}" ${result.page===result.pages?'disabled':''}>Далее</button><button data-cc-inv-page="${result.pages}" ${result.page===result.pages?'disabled':''}>»</button></div></div>`;
    const assignments={free:'Свободна',squad:'Отряд',archive:'Архив',laboratory:'Лаборатория',expedition:'Экспедиция',market:'Аукцион'};
    const rows=result.items.map(c=>{
      const unavailable=busy||c.is_locked||!['free','squad',null,undefined].includes(c.assignment)||c.is_broken;
      return `<div class="cc-item" data-cc-inventory-card="${c.id}"><div class="cc-row cc-between"><div class="cc-row">${media(c)}<div><b>#${c.id} · ${esc(rank(c))} · +${c.enhancement}</b><p class="cc-muted">${esc(plain(c.name))}</p><p class="cc-muted">Сила ${number(c.final_power??c.power).toLocaleString('ru-RU')} · навык ${c.skill_star}★ · ${esc(assignments[c.assignment]||c.assignment||'Свободна')}${c.is_broken?' · сломана':''} · заточка ${c.next_enhance_chance??'—'}%</p></div></div><details class="cc-card-actions" data-cc-detail="card-actions-${c.id}" ${display.openActions?.get('card-actions-'+c.id)?'open':''}><summary>Действия</summary><div class="cc-row">${(c.is_awakened?[['enhance','Заточить'],['reroll','Статы'],['potential','Потенциал'],['rune','Руна basic']]:[['awaken','Пробудить']]).map(([kind,label])=>`<button data-cc-card="${c.id}" data-kind="${kind}" ${unavailable?'disabled':''}>${label}</button>`).join('')}</div></details></div></div>`;
    }).join('');
    const filterCount=[view.rank&&view.rank!=='all',view.assignment&&view.assignment!=='all',view.sort&&view.sort!=='power'].filter(Boolean).length;
    return `<div data-cc-inventory><style>.cc-card-media{position:relative;display:block;width:38px;height:54px;flex-shrink:0;overflow:hidden;border-radius:6px;background:linear-gradient(135deg,#4964a8,#48355b)}.cc-card-fallback{position:absolute;inset:0;display:grid;place-items:center;font-weight:900;color:#fff}.cc-card-media .cc-card-image{position:relative;display:block;width:100%;height:100%}</style><form data-cc-inv-search class="cc-inventory-search"><input name="query" value="${esc(view.query||'')}" placeholder="ID, имя или навык" aria-label="Поиск карт"><button type="submit">Найти</button><button type="button" data-cc-inv-reset>Сбросить</button></form><details class="cc-fold" data-cc-detail="inventory-filters" ${display.filtersOpen?'open':''}><summary><span class="cc-fold-label">Фильтры и сортировка</span><small class="cc-fold-meta">${filterCount?`Активно: ${filterCount}`:'Все карты'}</small><span aria-hidden="true">⌄</span></summary><div class="cc-fold-body cc-grid"><label><span>Ранг</span><select data-cc-inv-setting="rank">${options('rank',[['all','Все ранги'],...ranks.map(r=>[r,r])])}</select></label><label><span>Занятость</span><select data-cc-inv-setting="assignment">${options('assignment',[['all','Все карты'],['free','Свободные'],['squad','В отряде'],['archive','В архиве'],['laboratory','В лаборатории'],['expedition','В экспедиции'],['broken','Сломанные']])}</select></label><label><span>Сортировка</span><select data-cc-inv-setting="sort">${options('sort',[['power','По силе'],['enhancement','По заточке'],['id','Сначала новые']])}</select></label></div></details><p class="cc-muted">Карт: ${result.total}${result.filtered!==result.total?` · найдено ${result.filtered}`:''}</p>${pager()}${rows||'<p>Подходящих карт нет.</p>'}${result.items.length?pager():''}</div>`;
  }
  function bindMedia(root) {
    root.querySelectorAll('.cc-card-media img,.cc-card-media video').forEach(media=>{
      media.addEventListener('error',()=>{media.style.visibility='hidden';});
      if(media.tagName==='VIDEO')media.addEventListener('loadedmetadata',()=>{try{media.currentTime=Math.min(.05,Number.isFinite(media.duration)?media.duration/2:.05);}catch{}},{once:true});
    });
  }
  const exported={select,render,media,mediaUrl,bindMedia};
  globalThis.SailorCityInventoryView=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();
