/* Native notification categories, account-bound reads and explicit cleanup. */
(() => {
  const GROUPS = {
  "updates": [
    "new_chapter",
    "new_chapters",
    "free_chapter",
    "free_chapters",
    "daily_free_chapters",
    "new_popular_title",
    "we_have_to_delete_title",
    "title_was_changed",
    "title_has_new_card"
  ],
  "social": [
    "new_reply_on_your_comment",
    "new_comment_under_post",
    "comment_rank",
    "new_post_by_user",
    "new_friendship_request",
    "friendship_request_accepted",
    "friendship_request_rejected",
    "new_exchange_request",
    "exchange_request_accepted",
    "exchange_request_rejected",
    "you_got_something",
    "happy_birthday",
    "two_factor_authentication",
    "your_card_was_dropped_in_random_deck",
    "your_was_invited_to_publisher",
    "new_post_by_publisher",
    "new_post_by_club",
    "club_level_up",
    "club_new_regression",
    "you_were_kicked",
    "delay_club_deleting",
    "club_was_deleted",
    "new_club_invite_request",
    "club_invite_rejected",
    "you_joined_club",
    "your_weekly_club_reward_card_gift",
    "club_fee_conditions_changed",
    "club_fee_reminder",
    "club_fee_overdue",
    "bp_new_season",
    "bp_end_season",
    "bp_can_claim_reward",
    "bp_remind_reward"
  ],
  "important": [
    "payment_success",
    "payment_failure",
    "payment_success_with_bonus",
    "success_adv_purchase",
    "success_buy_premium",
    "success_continue_premium",
    "failure_continue_premium",
    "premium_was_ended",
    "premium_will_continue_tomorrow",
    "not_enough_money_to_continue_premium_tomorrow",
    "not_enough_money_to_continue_premium",
    "partial_refunded",
    "full_refunded",
    "double_refund",
    "refund_for_some_bought_chapters",
    "special_offer",
    "burn_tickets",
    "free_tickets",
    "not_enough_money_on_your_card",
    "your_card_was_lost",
    "custom_notification",
    "panel_request_notification",
    "new_request_to_monetization",
    "monetization_request_accepted",
    "monetization_request_rejected",
    "tech_work",
    "your_report_reaction",
    "your_scan_was_rejected",
    "your_team_got_strike",
    "your_card_was_deleted",
    "cannot_add_new_card"
  ],
  "social-comments-personal": [
    "new_reply_on_your_comment",
    "new_comment_under_post"
  ],
  "social-updates-personal": [
    "comment_rank",
    "new_post_by_user",
    "new_friendship_request",
    "friendship_request_accepted",
    "friendship_request_rejected",
    "new_exchange_request",
    "exchange_request_accepted",
    "exchange_request_rejected",
    "you_got_something",
    "happy_birthday",
    "two_factor_authentication",
    "your_card_was_dropped_in_random_deck",
    "your_was_invited_to_publisher"
  ],
  "social-updates-publisher": [
    "new_post_by_publisher"
  ],
  "social-updates-club": [
    "new_post_by_club",
    "club_level_up",
    "club_new_regression",
    "you_were_kicked",
    "delay_club_deleting",
    "club_was_deleted",
    "new_club_invite_request",
    "club_invite_rejected",
    "you_joined_club",
    "your_weekly_club_reward_card_gift",
    "club_fee_conditions_changed",
    "club_fee_reminder",
    "club_fee_overdue"
  ],
  "social-general": [
    "bp_new_season",
    "bp_end_season",
    "bp_can_claim_reward",
    "bp_remind_reward"
  ],
  "important-payments": [
    "payment_success",
    "payment_failure",
    "payment_success_with_bonus",
    "success_adv_purchase",
    "success_buy_premium",
    "success_continue_premium",
    "failure_continue_premium",
    "premium_was_ended",
    "premium_will_continue_tomorrow",
    "not_enough_money_to_continue_premium_tomorrow",
    "not_enough_money_to_continue_premium",
    "partial_refunded",
    "full_refunded",
    "double_refund",
    "refund_for_some_bought_chapters",
    "special_offer",
    "burn_tickets",
    "free_tickets",
    "not_enough_money_on_your_card",
    "your_card_was_lost"
  ],
  "important-system": [
    "custom_notification",
    "panel_request_notification",
    "new_request_to_monetization",
    "monetization_request_accepted",
    "monetization_request_rejected",
    "tech_work",
    "your_report_reaction",
    "your_scan_was_rejected",
    "your_team_got_strike",
    "your_card_was_deleted",
    "cannot_add_new_card"
  ]
};
  const FREE = ['free_chapter','free_chapters','daily_free_chapters'];
  const MIXED = ['new_chapter','new_chapters'];
  const SECTIONS = [
    ['updates','Обновления',[['updates-free','Бесплатные главы'],['updates-paid','Платные главы'],['updates','Все обновления']]],
    ['social','Социальное',[['social-comments-personal','Комментарии'],['social-updates-personal','Обновления'],['social-updates-publisher','Паблишеры'],['social-updates-club','Гильдии'],['social-general','Другое'],['social','Всё социальное']]],
    ['important','Важное',[['important-payments','Платежи'],['important-system','Системное'],['important','Всё важное']]]
  ];
  const escape = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const sum = (summary, types) => (summary || []).filter(r=>types.includes(r.type)).reduce((n,r)=>n+r.read+r.unread,0);
  const signature = summary => JSON.stringify((summary || []).filter(r=>MIXED.includes(r.type)).map(r=>[r.type,r.read,r.unread,r.latest_notification?.uuid || '']).sort());
  function chapterKind(row) {
    if (FREE.includes(row?.type)) return 'free';
    if (!MIXED.includes(row?.type)) return null;
    const text = String(row.text || '').replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/\s+/g,' ').trim().toLowerCase();
    if (/в платном доступе/.test(text)) return 'paid';
    if (/добавлен[аы] нов(?:ая|ые) глав/.test(text) && !/платн|покуп|тикет/.test(text)) return 'free';
    return null;
  }
  function normalizeSummary(data) {
    if (!Array.isArray(data)) throw Error('Сайт вернул некорректную сводку уведомлений.');
    const seen = new Set();
    return data.map(row=>{
      if (!row || typeof row.type !== 'string' || !row.type || seen.has(row.type) || ![row.read,row.unread].every(n=>Number.isSafeInteger(n)&&n>=0)) throw Error('Не удалось подтвердить счётчики уведомлений.');
      seen.add(row.type); return {...row};
    });
  }
  function deletionPlan(key, summary, details) {
    if (key === 'updates-free' || key === 'updates-paid') {
      if (!details || details.signature !== signature(summary)) throw Error('Сначала нужно уточнить доступ к главам.');
      const uuids = details[key === 'updates-free' ? 'free' : 'paid'];
      const items = key === 'updates-free' && sum(summary,FREE) ? [{types:[...FREE]}] : [];
      for (let i=0;i<uuids.length;i+=100) items.push({uuids:uuids.slice(i,i+100)});
      return items;
    }
    const types = key === 'all' ? summary.map(r=>r.type) : GROUPS[key];
    if (!types) throw Error('Неизвестная категория уведомлений.');
    return sum(summary,types) ? [{types:[...types]}] : [];
  }
  function create({request,identity,scope=()=>'',onChange=()=>{},onCleared=null,now=Date.now}) {
    const model = {accountId:0,tab:'updates',summary:null,details:null,loading:false,detailLoading:false,busy:false,error:'',detailError:'',message:'',checkedAt:0};
    let generation=0, owner=null, detailJob=null;
    const emit=()=>onChange();
    const scopeCheck=o=>{if (String(scope())!==o.scope) throw Error('Аккаунт изменился — операция остановлена.');};
    async function identify() {
      const token=String(scope()),id=Number(await identity());
      if (!id || token!==String(scope())) throw Error('Не удалось подтвердить текущий аккаунт.');
      return {id,scope:token};
    }
    async function assertOwner(o) { scopeCheck(o); const fresh=await identify();if(fresh.id!==o.id || fresh.scope!==o.scope) throw Error('Аккаунт изменился — операция остановлена.'); }
    async function api(path,options) {
      const response=await request(path,options);
      if (!response?.ok) throw Error(`Уведомления: HTTP ${response?.status || '?'}${response?.data?.detail ? ' · '+response.data.detail : ''}`);
      return response.data;
    }
    const summary=async o=>{
      const rows=normalizeSummary(await api('/api/v2/users/notifications/summary-by-type/'));
      if(o && rows.some(r=>r.latest_notification?.user_id!=null && Number(r.latest_notification.user_id)!==o.id))throw Error('Сводка относится к другому аккаунту.');
      return rows;
    };
    async function scan(o,rows,g=generation) {
      const expected=sum(rows,MIXED), found=new Set(), result={free:[],paid:[],unknown:0,signature:signature(rows),at:now()};
      if (!expected) return result;
      for (const isRead of [false,true]) {
        const statusExpected=rows.filter(r=>MIXED.includes(r.type)).reduce((n,r)=>n+(isRead?r.read:r.unread),0);
        if(!statusExpected)continue;
        let statusCount=0;
        for (let page=1;page<=1000;page++) {
          if(g!==generation)throw Error('Загрузка заменена новой проверкой.');
          scopeCheck(o);
          const query=new URLSearchParams({count:'20',page:String(page),is_read:String(isRead)});for(const type of MIXED)query.append('types',type);
          const entries=await api('/api/v2/users/notifications/?'+query);
          scopeCheck(o);
          if (!Array.isArray(entries)) throw Error('Сайт вернул неполный список уведомлений.');
          for (const row of entries) {
            if (!MIXED.includes(row?.type) || Number(row.user_id)!==o.id || row.is_read!==isRead || typeof row.uuid!=='string' || !row.uuid || found.has(row.uuid)) throw Error('Список уведомлений изменился или фильтр сайта не подтверждён. Обнови данные.');
            found.add(row.uuid);statusCount++;const kind=chapterKind(row);if(kind)result[kind].push(row.uuid);else result.unknown++;
          }
          if(statusCount===statusExpected)break;
          if(entries.length<20 || statusCount>statusExpected || page===1000)throw Error('Количество уведомлений изменилось. Обнови данные перед очисткой.');
        }
      }
      if(found.size!==expected)throw Error('Не удалось получить все уведомления выбранных типов.');
      await assertOwner(o);
      if(signature(await summary(o))!==result.signature)throw Error('Появились новые уведомления. Обнови данные перед очисткой.');
      return result;
    }
    async function ensureDetails(g=generation,o=owner) {
      if (!o || !model.summary) return;
      if (model.details?.signature===signature(model.summary) && now()-model.details.at<60000) return model.details;
      if (detailJob?.g===g) return detailJob.promise;
      model.detailLoading=true;model.detailError='';emit();
      const promise=(async()=>{
        try {const details=await scan(o,model.summary,g);if(g===generation){model.details=details;return details;}}
        catch(error){if(g===generation){model.details=null;model.detailError=error.message;}}
        finally{if(g===generation){model.detailLoading=false;detailJob=null;emit();}}
      })();
      detailJob={g,promise};return promise;
    }
    async function load() {
      if(model.busy)return;
      const cachedOwner=owner,cachedDetails=model.details;
      const g=++generation;owner=null;model.accountId=0;model.summary=null;model.details=null;model.loading=true;model.detailLoading=false;model.error='';model.detailError='';model.message='';emit();
      try {
        const o=await identify(),rows=await summary(o);await assertOwner(o);
        if(g!==generation)return;owner=o;model.accountId=o.id;model.summary=rows;model.checkedAt=now();
        if(cachedOwner?.id===o.id && cachedOwner.scope===o.scope && cachedDetails?.signature===signature(rows) && now()-cachedDetails.at<60000)model.details=cachedDetails;
      }catch(error){if(g===generation)model.error=error.message;}
      finally{if(g===generation){model.loading=false;emit();}}
      if(g===generation && model.tab==='updates' && owner) await ensureDetails(g,owner);
    }
    function count(key,rows=model.summary,details=model.details) {
      if(!rows)return null;
      if(key==='updates-free')return details?.signature===signature(rows) ? sum(rows,FREE)+details.free.length : null;
      if(key==='updates-paid')return details?.signature===signature(rows) ? details.paid.length : null;
      return sum(rows,key==='all'?rows.map(r=>r.type):GROUPS[key]||[]);
    }
    async function clear(key) {
      if(model.busy || model.loading || !owner || !model.summary)return;
      const g=++generation,o=owner;detailJob=null;model.detailLoading=false;model.busy=true;model.error='';model.message='Проверяю выбранную категорию…';emit();
      let sent=0,completed=null;
      try {
        await assertOwner(o);const before=await summary(o);
        let details=model.details;
        if(['updates-free','updates-paid'].includes(key) && (details?.signature!==signature(before) || now()-details.at>=60000)) details=await scan(o,before);
        const items=deletionPlan(key,before,details);
        const expected=count(key,before,details);
        for(let i=0;i<items.length;i++){
          if(g!==generation)throw Error('Представление аккаунта изменилось — очистка остановлена.');
          await assertOwner(o);model.message=`Очищаю уведомления · ${i+1}/${items.length}`;emit();
          // One exact batch at a time. Accepted/uncertain writes are never retried.
          await api('/api/v2/users/notifications/delete/',{method:'POST',accountId:o.id,body:{items:[items[i]]}});sent++;
        }
        await assertOwner(o);const after=await summary(o);let afterDetails=null;
        if(['updates-free','updates-paid'].includes(key))afterDetails=await scan(o,after);
        if(g!==generation)return;
        model.summary=after;model.details=afterDetails;model.checkedAt=now();model.detailError='';
        const remaining=count(key,after,afterDetails);
        model.message=remaining===0 ? `Очищено: ${expected}. Категория пуста.` : `Сверено с сайтом: осталось ${remaining}. Новые записи автоматически не удаляются.`;
        if(sent)completed={key,accountId:o.id,requests:sent,remaining};
      }catch(error){if(g===generation){model.summary=null;model.details=null;model.error=`${error.message}${sent?' Часть запросов уже выполнена.':''} Повтор автоматически не отправлен; обнови данные.`;model.message='';}}
      finally{model.busy=false;emit();}
      if(g===generation && completed && !model.error && typeof onCleared==='function') {
        if(String(scope())!==o.scope)return;
        if(onCleared(completed)!==false)return;
      }
      if(g===generation && !model.error && model.tab==='updates')await ensureDetails(g,o);
    }
    function view() {
      const active=SECTIONS.find(s=>s[0]===model.tab)||SECTIONS[0],fmt=n=>n==null?'—':n.toLocaleString('ru-RU');
      const disabled=model.busy||model.loading||!model.summary;
      const rows=active[2].map(([key,label])=>{
        const value=count(key),wait=value==null&&key.startsWith('updates-');
        return `<div class="rh-notification-row"><div><strong>${label}</strong>${wait?'<small>Уточняю доступ к главам…</small>':''}</div><span class="rh-notification-count">${fmt(value)}</span><button type="button" class="ghost" data-notification-clear="${key}" ${disabled||value==null||value===0?'disabled':''}>Очистить</button></div>`;
      }).join('');
      return `<section class="rh-notifications"><div class="rh-notification-head"><div><span class="muted">${model.accountId?'Аккаунт #'+model.accountId:'Проверка аккаунта'}</span><button type="button" class="ui-help" data-ui-help="Удаляет уведомления выбранной категории на сайте, включая прочитанные. Уведомления о главах разделяются по доступу, указанному в самом уведомлении. Действия запускаются только кнопками." aria-label="Об очистке уведомлений">?</button></div><button type="button" class="ghost" data-notification-refresh ${model.busy||model.loading?'disabled':''}>Обновить</button></div>
        <div class="sub-tabs" role="tablist" aria-label="Категории уведомлений">${SECTIONS.map(([id,label])=>`<button type="button" class="sub-tab ${model.tab===id?'active':''}" data-notification-tab="${id}">${label} <span>${fmt(count(id))}</span></button>`).join('')}</div>
        ${model.loading?'<div class="empty">Загружаю уведомления с сайта…</div>':rows}
        ${model.error?`<p class="rh-notification-error" role="alert">${escape(model.error)}</p>`:''}
        ${model.detailError&&model.tab==='updates'?`<p class="rh-notification-error" role="status">${escape(model.detailError)}</p>`:''}
        ${model.details?.unknown&&model.tab==='updates'?`<p class="muted">Без точного доступа: ${model.details.unknown}. Эти записи доступны только для общей очистки обновлений.</p>`:''}
        <p class="rh-notification-status" role="status">${escape(model.message)}</p>
        <div class="rh-notification-foot"><a href="${escape('/user/notifications/0?tab='+model.tab+'&status=0')}" target="_blank" rel="noopener">Открыть на сайте ↗</a><button type="button" class="ghost" data-notification-clear="all" ${disabled||!count('all')?'disabled':''}>Очистить все уведомления · ${fmt(count('all'))}</button></div></section>`;
    }
    function bind(root) {
      root.querySelector('[data-notification-refresh]')?.addEventListener('click',()=>{load();});
      for(const button of root.querySelectorAll('[data-notification-tab]'))button.addEventListener('click',()=>{model.tab=button.dataset.notificationTab;emit();if(model.tab==='updates'&&!model.busy)ensureDetails();});
      for(const button of root.querySelectorAll('[data-notification-clear]'))button.addEventListener('click',()=>{clear(button.dataset.notificationClear);});
    }
    return {load,clear,view,bind,count,get state(){return {...model};}};
  }
  const api={GROUPS,FREE,MIXED,SECTIONS,chapterKind,normalizeSummary,deletionPlan,signature,create};
  globalThis.ReMangaNotifications=api;
  if(typeof module!=='undefined')module.exports=api;
})();
