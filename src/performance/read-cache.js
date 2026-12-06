(() => {
  'use strict';
  const copy=value=>value==null?value:structuredClone(value);
  class AccountCache {
    constructor(storage=globalThis.chrome?.storage?.local){this.storage=storage;this.memory=new Map();}
    key(owner,kind){if(!Number.isSafeInteger(Number(owner))||Number(owner)<=0)throw Error('Аккаунт для кэша не подтверждён.');return `rh-view-cache:1:${Number(owner)}:${kind}`;}
    async read(owner,kind,maxAge=86400000){
      const key=this.key(owner,kind);let entry=this.memory.get(key);
      if(!entry&&this.storage)try{entry=(await this.storage.get(key))[key];}catch{}
      if(!entry||entry.owner!==Number(owner)||Date.now()-entry.at>maxAge)return null;
      this.memory.set(key,entry);return copy(entry.value);
    }
    async write(owner,kind,value){
      const key=this.key(owner,kind),entry={owner:Number(owner),at:Date.now(),value:copy(value)};this.memory.set(key,entry);
      while(this.memory.size>12)this.memory.delete(this.memory.keys().next().value);
      // Display cache failure must never turn a successful live read into an error.
      if(this.storage)try{if(JSON.stringify(entry).length<1500000)await this.storage.set({[key]:entry});}catch{}
    }
    async remove(owner,kind){const key=this.key(owner,kind);this.memory.delete(key);if(this.storage?.remove)await this.storage.remove(key).catch(()=>{});}
  }
  async function pages(load,{limit=120,width=3,key=item=>item.id}={}) {
    const all=[],seen=new Set();let page=1;
    while(page<=limit){
      const numbers=Array.from({length:page===1?1:Math.min(width,limit-page+1)},(_,i)=>page+i);
      const results=await Promise.allSettled(numbers.map(load));
      const throttled=results.find(row=>row.status==='rejected'&&(row.reason?.status===429||/429|1015|rate.?limit/i.test(String(row.reason?.message))));if(throttled)throw throttled.reason;
      for(let i=0;i<results.length;i++){
        const row=results[i];if(row.status==='rejected')throw row.reason;
        const data=row.value,items=Array.isArray(data?.results)?data.results:null;
        if(!items)throw Error('Сервер вернул неизвестный формат инвентаря.');
        for(const item of items){const id=String(key(item)||'');if(!id||seen.has(id))throw Error('Инвентарь изменился во время загрузки. Повторите сканирование.');seen.add(id);all.push(item);}
        if(!data.next)return all;
        if(!items.length)throw Error('Получена пустая страница внутри инвентаря.');
      }
      page+=numbers.length;
    }
    throw Error('Получен неполный инвентарь; сохранённые данные не заменены.');
  }
  const exported={AccountCache,pages};globalThis.ReMangaReadCache=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();
