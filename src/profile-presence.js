/* Public profile presence; inherits the site's palette and the owner's theme. */
(() => {
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const plural=(n,forms)=>n%10===1&&n%100!==11?forms[0]:n%10>=2&&n%10<=4&&(n%100<10||n%100>=20)?forms[1]:forms[2];
  function describe(data={},now=Date.now()) {
    const timestamp=typeof data.lastSeen==='string'&&data.lastSeen.trim()?Date.parse(data.lastSeen):NaN;
    const valid=Number.isFinite(timestamp)&&timestamp>0&&timestamp<=now+60000;
    const online=data.isOnline===true;
    let relative='';
    if(valid){
      const minutes=Math.max(0,Math.floor((now-timestamp)/60000)),hours=Math.floor(minutes/60),days=Math.floor(hours/24);
      relative=minutes<2?'Только что':minutes<60?`${minutes} ${plural(minutes,['минуту','минуты','минут'])} назад`
        :hours<24?`${hours} ${plural(hours,['час','часа','часов'])} назад`
        :days<30?`${days} ${plural(days,['день','дня','дней'])} назад`
        :days<365?`${Math.floor(days/30)} ${plural(Math.floor(days/30),['месяц','месяца','месяцев'])} назад`
        :`${Math.floor(days/365)} ${plural(Math.floor(days/365),['год','года','лет'])} назад`;
    }
    return {kind:online?'online':data.isOnline===false||valid?'offline':'unknown',
      label:online?'В сети':relative|| (data.isOnline===false?'Не в сети':'Статус недоступен'),
      caption:online?'Сейчас на ReManga':valid?'Последний визит':'Время посещения не указано',
      timestamp:!online&&valid?timestamp:null};
  }
  function render(data, {now=Date.now(),includeInsights=true,timeZone}={}) {
    const p=describe(data,now),opts=timeZone?{timeZone}:{};
    const date=p.timestamp?new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',...opts}).format(p.timestamp):'';
    const time=p.timestamp?new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',...opts}).format(p.timestamp):'';
    const exact=p.timestamp?`<time class="rho-date" datetime="${new Date(p.timestamp).toISOString()}" title="Последний визит: ${esc(date)}, ${esc(time)}"><span>${esc(date)}</span><b>${esc(time)}</b></time>`:'';
    const rows=[];
    if(includeInsights&&!data.isPrivate){
      const joined=data.joined?Date.parse(data.joined):NaN;
      if(Number.isFinite(joined))rows.push(['Регистрация',new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',...opts}).format(joined)]);
      if(data.subscribers!=null&&Number.isFinite(Number(data.subscribers))&&Number(data.subscribers)>=0)rows.push(['Подписчики',new Intl.NumberFormat('ru-RU').format(Number(data.subscribers))]);
    }
    const meta=rows.length?`<dl class="rho-meta">${rows.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`:'';
    return {kind:p.kind,html:`<div class="rho-shell"><div class="rho-presence"><span class="rho-indicator" aria-hidden="true"><i></i></span><div class="rho-copy"><span class="rho-caption">${esc(p.caption)}</span><b>${esc(p.label)}</b></div>${exact}</div>${meta}</div>`};
  }
  const styles=`
    #rh-online-frame{width:100%;max-width:520px;margin-top:12px;font-family:inherit;color:hsl(var(--r-foreground,0 0% 98%));font-size:12px;box-sizing:border-box}
    #rh-online-frame *{box-sizing:border-box}
    #rh-online-frame.rho-online{width:fit-content;max-width:100%}
    #rh-online-frame .rho-shell{border:1px solid var(--theme-border-color,hsl(var(--r-border,240 4% 20%)));border-radius:16px;background:var(--section-background-color,hsl(var(--r-card,225 8% 11%)));overflow:hidden}
    #rh-online-frame .rho-presence{display:flex;align-items:center;gap:11px;padding:11px 14px;min-height:58px;background:linear-gradient(110deg,rgba(148,163,184,.06),transparent 65%)}
    #rh-online-frame .rho-indicator{display:grid;place-items:center;width:30px;height:30px;flex:0 0 30px;border-radius:11px;background:rgba(148,163,184,.10);color:#94a3b8}
    #rh-online-frame .rho-indicator i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 0 4px rgba(148,163,184,.10)}
    #rh-online-frame.rho-online .rho-indicator{background:rgba(34,197,94,.12);color:#22c55e}
    #rh-online-frame.rho-online .rho-indicator i{box-shadow:0 0 0 4px rgba(34,197,94,.10)}
    #rh-online-frame.rho-online .rho-presence{background:linear-gradient(110deg,rgba(34,197,94,.07),transparent 70%)}
    #rh-online-frame .rho-copy{min-width:0;display:flex;flex-direction:column;gap:4px}
    #rh-online-frame .rho-caption{font-size:10px;line-height:1.2;font-weight:500;color:hsl(var(--r-muted-foreground,215 15% 65%))}
    #rh-online-frame .rho-copy>b{font-size:13px;line-height:1.25;font-weight:600;overflow-wrap:anywhere}
    #rh-online-frame .rho-date{margin-left:auto;padding-left:12px;flex:none;border-left:1px solid hsl(var(--r-border,240 4% 20%));display:flex;flex-direction:column;gap:4px;align-items:flex-end;font-size:10px;line-height:1.2;color:hsl(var(--r-muted-foreground,215 15% 65%));font-variant-numeric:tabular-nums}
    #rh-online-frame .rho-date b{font-size:12px;color:inherit;font-weight:600}
    #rh-online-frame .rho-meta{display:flex;gap:24px;margin:0;padding:9px 14px;border-top:1px solid hsl(var(--r-border,240 4% 20%));font-size:10px;line-height:1.4}
    #rh-online-frame .rho-meta>div{display:flex;gap:7px;min-width:0;flex-wrap:wrap}
    #rh-online-frame dt{color:hsl(var(--r-muted-foreground,215 15% 65%))}
    #rh-online-frame dd{margin:0;font-weight:600}
    @media(max-width:640px){#rh-online-frame{margin-top:9px}#rh-online-frame .rho-presence{padding:10px;gap:9px}#rh-online-frame .rho-date{padding-left:8px}#rh-online-frame .rho-meta{gap:12px;padding:8px 10px;flex-wrap:wrap}}
    @media(max-width:340px){#rh-online-frame .rho-indicator{display:none}}
  `;
  globalThis.ReMangaProfilePresence={describe,render,styles};
  if(typeof module!=='undefined')module.exports=globalThis.ReMangaProfilePresence;
})();
