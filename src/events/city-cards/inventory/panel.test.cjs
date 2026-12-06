const test=require('node:test');
const assert=require('node:assert/strict');
const view=require('./panel.js');
const cards=Array.from({length:848},(_,i)=>({id:i+1,card_id:10000+i,rank:i%2?'rank_s':'rank_f',final_power:i+1,assignment:i<5?'squad':'free',is_awakened:true,skill_star:1,enhancement:0}));
test('all 848 cards are reachable through bounded pages without changing source order',()=>{
  const seen=new Set();for(let page=1;page<=22;page++){const s=view.select(cards,{page,sort:'power'});assert.ok(s.items.length<=40);for(const c of s.items){assert.ok(!seen.has(c.id));seen.add(c.id);}}
  assert.equal(seen.size,848);assert.equal(cards[0].id,1);
});
test('rank, assignment and exact inventory ID search can reach a card outside the old first-100 slice',()=>{
  const r=view.select(cards,{query:'847',rank:'F',assignment:'free',sort:'power'});assert.equal(r.items[0].id,847);assert.equal(r.filtered,1);
  assert.equal(view.select(cards,{assignment:'squad'}).filtered,5);
});
test('video covers use bounded non-autoplay video and URL schemes are restricted',()=>{
  const html=view.media({...cards[0],cover:{mid:'/media/card.webm'}});
  assert.match(html,/<video/);assert.doesNotMatch(html,/<img|autoplay/);assert.match(html,/preload="metadata"/);
  assert.equal(view.mediaUrl('https://cdn.remanga.org/card.webp'),'https://cdn.remanga.org/card.webp');
  assert.equal(view.mediaUrl('http://example.com/x'),'');
});
