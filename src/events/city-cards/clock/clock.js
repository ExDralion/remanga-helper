(() => {
  'use strict';
  function stamp(value) {
    if(typeof value==='number')return value;
    if(!value||typeof value!=='string')return NaN;
    const text=value.trim().replace(' ','T');
    return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)?text:text+'+03:00');
  }
  function format(value) {
    const at=stamp(value);
    return Number.isFinite(at)?new Date(at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' МСК':'—';
  }
  const exported={stamp,format};
  globalThis.SailorCityClock=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();
