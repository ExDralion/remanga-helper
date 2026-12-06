/* Read-only deck preview; opening is delegated to the existing account-bound runner. */
(() => {
  const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rank=v=>String(v||'?').replace(/^rank_/i,'').toUpperCase();
  const quantities=count=>[...new Set([1,2,5,10,Math.min(100,Math.floor(Number(count)||0))])].filter(n=>n>0&&n<=count);
  function create({load,getOwner,getScope=()=>'',getTheme=()=> 'midnight',getCover=p=>p.cover||'',onOpen}) {
    const cache=new Map();let current=null,sequence=0;
    function close(){sequence++;if(current){current.dialog.close();current.host.remove();current=null;}}
    function show(pack) {
      close();
      const owner=Number(getOwner()),scope=String(getScope()),id=Number(pack?.id),limit=Math.min(100,Math.max(0,Math.floor(Number(pack?.count)||0)));
      if(!owner||!id)return;
      const generation=sequence,theme=getTheme();
      const host=document.createElement('div');host.id='rh-pack-preview';const root=host.attachShadow({mode:'open'});document.documentElement.append(host);
      root.innerHTML=`<style>
        :host{all:initial;font:13px/1.5 "Segoe UI",system-ui,sans-serif;--bg:#11151e;--text:#e9edf6;--muted:#96a1b7;--line:#8999b22e;--accent:#a0aaff;--soft:#a0aaff15;color-scheme:dark}
        :host([data-theme=forest]){--bg:#101c18;--text:#e6efe4;--muted:#9eb1a4;--line:#bdd6bb20;--accent:#a6d49c;--soft:#a6d49c13}
        :host([data-theme=light]){--bg:#fcfcfd;--text:#202738;--muted:#69758b;--line:#2734511c;--accent:#5a55db;--soft:#6057d812;color-scheme:light}
        :host([data-theme=black]){--bg:#101010;--text:#ededed;--muted:#a0a0a0;--line:#ffffff24;--accent:#dedede;--soft:#ffffff0d}
        :host([data-theme=aurora]){--bg:#0e1921;--text:#e4f4f7;--muted:#93b1bc;--line:#a4d5df20;--accent:#76d9df;--soft:#76d9df12}
        *{box-sizing:border-box}button,input{font:inherit}button{cursor:pointer}button:disabled{opacity:.4;cursor:default}button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
        .modal{position:fixed;width:min(940px,calc(100vw - 32px));max-width:none;max-height:calc(100dvh - 32px);margin:auto;padding:28px;border:1px solid var(--line);border-radius:22px;background:var(--bg);color:var(--text);box-shadow:0 24px 90px #0007;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
        .modal::backdrop{background:#03070dbb;backdrop-filter:blur(6px)}.close{position:absolute;right:17px;top:17px;width:32px;height:32px;padding:0;border:1px solid var(--line);border-radius:9px;background:var(--soft);color:var(--muted);font-size:22px}
        .eyebrow{font-size:10px;color:var(--muted);letter-spacing:1.5px;text-transform:uppercase}.hero{display:flex;flex-direction:column;align-items:center;text-align:center;gap:9px;margin:0 auto 28px;max-width:650px}.cover{width:190px;height:190px;object-fit:contain;display:block;filter:drop-shadow(0 12px 16px #0003)}h2{font-size:25px;letter-spacing:-.6px;line-height:1.25;font-weight:650;margin:0;overflow-wrap:anywhere}.owned{font-size:11px;color:var(--muted)}
        .controls{display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:10px;margin-top:10px}.stepper{display:flex;align-items:center;border:1px solid var(--line);border-radius:8px;height:39px}.stepper button{border:0;background:none;color:var(--text);width:32px;height:36px}.stepper input{appearance:textfield;width:42px;min-width:0;padding:0;text-align:center;color:var(--text);background:none;border:0;outline:0}.stepper input::-webkit-inner-spin-button{appearance:none}
        .open{display:inline-flex;align-items:center;justify-content:center;gap:12px;padding:10px 22px;min-height:39px;border:0;border-radius:8px;background:var(--accent);color:var(--bg);font-size:12px;font-weight:650}.quick{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px}.quick button{padding:4px 9px;border:0;border-radius:6px;color:var(--muted);background:none;font-size:11px}.quick button[aria-pressed=true],.quick button:hover{background:var(--soft);color:var(--text)}.help{width:17px;height:17px;padding:0;border:1px solid var(--line);border-radius:50%;color:var(--muted);background:none;font-size:10px;cursor:help}
        .pool{border-top:1px solid var(--line);padding-top:22px}.pool-head{display:flex;align-items:center;justify-content:space-between;gap:15px;margin-bottom:15px}h3{margin:0;font-size:14px;font-weight:600}.pool-head span{font-size:11px;color:var(--muted)}.meta{display:flex;flex-wrap:wrap;gap:9px 20px;font-size:11px;color:var(--muted);margin:0 0 20px}.meta b{font-weight:600;color:var(--text)}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:20px 14px}.card{min-width:0}.card img,.card video{width:100%;aspect-ratio:2/3;object-fit:contain;display:block;border-radius:10px;background:var(--soft)}.card b{display:block;margin-top:8px;font-size:11px;line-height:1.4;overflow-wrap:anywhere}.card span{display:block;font-size:10px;color:var(--muted);margin-top:3px}.empty{padding:22px 0;color:var(--muted);font-size:12px}.error{color:#dc6c7a}.description{margin:0 0 18px;color:var(--muted);font-size:12px;line-height:1.7}.retry{border:1px solid var(--line);background:none;color:var(--text);padding:8px 12px;border-radius:8px}
        @media(max-width:600px){.modal{width:calc(100vw - 20px);max-height:calc(100dvh - 20px);padding:20px;border-radius:16px}.cover{width:150px;height:150px}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 10px}h2{font-size:22px}}
      </style><dialog class="modal" aria-label="${escape('Колода: '+pack.name)}"><button type="button" class="close" aria-label="Закрыть">×</button><span class="eyebrow">Мои колоды</span>
      <section class="hero"><img class="cover" src="${escape(getCover(pack))}" alt="${escape(pack.name)}" decoding="async"><h2>${escape(pack.name||'Колода')}</h2><span class="owned">В инвентаре: ${escape(pack.count)} шт.${pack.level?' · '+escape(pack.level):''}</span>
      <div class="controls"><div class="stepper"><button type="button" data-step="-1" aria-label="Уменьшить количество">−</button><input type="number" min="1" max="${limit}" value="1" aria-label="Количество колод"><button type="button" data-step="1" aria-label="Увеличить количество">+</button></div><button type="button" class="open" ${!limit?'disabled':''}>Открыть <span data-open-amount>×1</span></button><button type="button" class="help" title="Серия открывается по одной колоде. Выбери карту из каждой — следующая откроется сразу после подтверждения. Закрытие выбора останавливает серию. Максимум 100 колод за запуск." aria-label="О серии открытий">?</button></div>
      <div class="quick">${quantities(limit).map(n=>`<button type="button" data-quantity="${n}" aria-pressed="${n===1}">${n===Number(pack.count)&&limit>10?'Все · '+n:'×'+n}</button>`).join('')}</div></section><section class="pool"><div class="empty" role="status">Загружаю содержимое…</div></section></dialog>`;
      host.dataset.theme=theme;
      const dialog=root.querySelector('dialog'),pool=root.querySelector('.pool'),input=root.querySelector('input');
      current={host,dialog,id,owner,scope};
      const valid=()=>current?.host===host&&generation===sequence&&Number(getOwner())===owner&&String(getScope())===scope;
      const setQuantity=value=>{const n=Math.max(1,Math.min(limit||1,Math.floor(Number(value)||1)));input.value=String(n);root.querySelector('[data-open-amount]').textContent='×'+n;for(const b of root.querySelectorAll('[data-quantity]'))b.setAttribute('aria-pressed',String(Number(b.dataset.quantity)===n));};
      root.querySelector('.close').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)close();}});
      for(const b of root.querySelectorAll('[data-step]'))b.onclick=()=>setQuantity(Number(input.value)+Number(b.dataset.step));
      for(const b of root.querySelectorAll('[data-quantity]'))b.onclick=()=>setQuantity(b.dataset.quantity);
      input.onchange=()=>setQuantity(input.value);
      root.querySelector('.open').onclick=()=>{if(!valid()||!limit){close();return;}setQuantity(input.value);const count=Number(input.value);close();onOpen(id,count,owner);};
      dialog.showModal();
      const key=owner+':'+scope+':'+id;
      const paint=data=>{
        if(!valid())return;
        if(data.accountId!=null&&Number(data.accountId)!==owner)throw Error('Аккаунт изменился. Открой колоду заново.');
        const cards=Array.isArray(data.cards)?data.cards:[],guarantees=data.guarantors?.guarantors||{},ranks=Object.entries(data.rankCounts||{});
        const description=String(data.description||'').replace(/<[^>]*>/g,' ').trim();
        pool.innerHTML=`<div class="pool-head"><h3>Содержимое колоды</h3><span>${cards.length?cards.length+' карт':data.type==='random'?'Случайный состав':'Список недоступен'}</span></div>${description?`<p class="description">${escape(description)}</p>`:''}<div class="meta">${Object.entries(guarantees).filter(([,n])=>Number(n)>0).map(([r,n])=>`<span>Гарант <b>${escape(rank(r))}</b> · ${escape(n)} открытий</span>`).join('')}${ranks.map(([r,n])=>`<span><b>${escape(rank(r))}</b> ×${escape(n)}</span>`).join('')}</div>
          ${cards.length?`<div class="grid">${cards.map(c=>`<article class="card">${/\.webm(?:\?|$)/i.test(c.cover||'')?`<video src="${escape(c.cover)}" muted loop playsinline preload="metadata" aria-label="${escape(c.name||'Карта')}" data-card-media></video>`:`<img src="${escape(c.cover)}" alt="${escape(c.name||'Карта #'+c.id)}" loading="lazy" decoding="async">`}<b>${escape(c.name||'Карта #'+c.id)}</b><span>Ранг ${escape(rank(c.rank))}${c.title?' · '+escape(c.title):''}</span></article>`).join('')}</div>`:`<div class="empty">${data.type==='random'?'У этой колоды нет фиксированного состава. Сайт не передаёт список случайного пула.':'Сайт не передал список карт этой колоды.'}</div>`}`;
        for(const media of pool.querySelectorAll('[data-card-media]')){media.addEventListener('pointerenter',()=>media.play().catch(()=>{}));media.addEventListener('pointerleave',()=>media.pause());}
      };
      async function fetchPool(){
        try {const saved=cache.get(key);if(saved&&Date.now()-saved.at<60000){paint(saved.data);return;}const data=await load(id,owner);if(!valid())return;paint(data);cache.set(key,{at:Date.now(),data});}
        catch(error){if(valid()){pool.innerHTML=`<p class="empty error">${escape(error.message||error)}</p><button type="button" class="retry">Повторить загрузку</button>`;pool.querySelector('.retry').onclick=()=>{pool.innerHTML='<div class="empty">Загружаю содержимое…</div>';fetchPool();};}}
      }
      fetchPool();
    }
    return {show,close};
  }
  globalThis.ReMangaPackPreview={create,quantities};
  if(typeof module!=='undefined')module.exports=globalThis.ReMangaPackPreview;
})();
