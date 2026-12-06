(() => {
  'use strict';
  // A rolling pool: a slow request occupies only its own slot.
  async function parallel(items,limit,visit) {
    let next=0;
    const jobs=Array.from({length:Math.min(items.length,limit)},async()=>{
      while(next<items.length){const index=next++;await visit(items[index],index);}
    });
    const results=await Promise.allSettled(jobs);
    const failure=results.find(row=>row.status==='rejected');if(failure)throw failure.reason;
  }
  class ReadQueue {
    constructor(limit=6){this.limit=limit;this.active=0;this.waiting=[];}
    run(job){return new Promise((resolve,reject)=>{this.waiting.push({job,resolve,reject});this.drain();});}
    drain(){while(this.active<this.limit&&this.waiting.length){const item=this.waiting.shift();this.active++;Promise.resolve().then(item.job).then(item.resolve,item.reject).finally(()=>{this.active--;this.drain();});}}
  }
  class Record {
    constructor(storage,key,events){this.storage=storage;this.key=key;this.value={};this.loaded=false;this.loading=null;this.version=0;
      events?.addListener((changes,area)=>{if(area==='local'&&changes[key]){this.version++;this.value=structuredClone(changes[key].newValue||{});this.loaded=true;}});
    }
    async read(){
      if(!this.loaded){
        if(!this.loading){const version=this.version;const job=this.storage.get(this.key).then(data=>{if(this.version===version){this.value=data[this.key]||{};this.loaded=true;}}).finally(()=>{if(this.loading===job)this.loading=null;});this.loading=job;}
        await this.loading;
      }
      return structuredClone(this.value);
    }
    async write(value){const version=this.version;await this.storage.set({[this.key]:value});if(this.version===version){this.value=structuredClone(value);this.loaded=true;}}
  }
  function usable(snapshot) {
    if(!snapshot)return snapshot;
    const copy={...snapshot};
    // Last good values remain visible, but failed fields cannot authorize actions.
    for(const key of Object.keys(copy.errors||{}))delete copy[key];
    return copy;
  }
  const viewFields={overview:['profile','balances','squad','city','daily','archive','laboratory','expeditions'],collect:['daily','archive','laboratory','expeditions'],city:['city','archive','laboratory'],expeditions:['expeditions','expeditionLocations','city'],laboratory:['laboratory','shards','balances'],battles:['profile','squad','catacombs','locations','potions'],inventory:['cards'],equipment:['inventory'],summon:['summonCatalog','balances'],market:['myLots','marketRules'],settings:['city','archive','laboratory','expeditions','expeditionLocations','summonCatalog'],journal:[]};
  const ttl=key=>['expeditionLocations','locations','marketRules','summonShop'].includes(key)?300000:key==='cards'?60000:30000;
  const exported={parallel,ReadQueue,Record,usable,viewFields,ttl};
  globalThis.SailorCityLoading=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();
