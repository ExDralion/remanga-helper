const test=require('node:test'),assert=require('node:assert/strict');
const Presence=require('../../profile-presence');
const now=Date.parse('2026-11-01T17:00:00Z');
test('only an explicit server online flag displays online; missing dates never imply a recent visit',()=>{
 assert.equal(Presence.describe({isOnline:true},now).kind,'online');
 assert.equal(Presence.describe({},now).kind,'unknown');
 assert.equal(Presence.describe({isOnline:false},now).label,'Не в сети');
 assert.equal(Presence.describe({lastSeen:'invalid'},now).timestamp,null);
 assert.equal(Presence.describe({lastSeen:'2030-01-01T00:00:00Z'},now).timestamp,null);
});
test('relative and exact visit times agree and unknown dates do not render a fabricated timestamp',()=>{
 const data={isOnline:false,lastSeen:'2026-11-01T12:00:00Z'};
 assert.equal(Presence.describe(data,now).label,'5 часов назад');
 const view=Presence.render(data,{now,timeZone:'Europe/Kiev'});
 assert.match(view.html,/01\.11\.2026/);assert.match(view.html,/14:00/);
 assert.match(view.html,/datetime="2026-11-01T12:00:00\.000Z"/);
 assert.doesNotMatch(Presence.render({isOnline:false},{now}).html,/<time/);
 assert.doesNotMatch(Presence.render({isOnline:true,lastSeen:data.lastSeen},{now}).html,/<time/);
});
test('insights are optional and missing or private statistics are not represented as zeros',()=>{
 assert.doesNotMatch(Presence.render({isOnline:false},{now}).html,/rho-meta/);
 assert.match(Presence.render({subscribers:0},{now}).html,/Подписчики/);
 assert.doesNotMatch(Presence.render({subscribers:2,isPrivate:true},{now}).html,/Подписчики/);
 assert.doesNotMatch(Presence.render({subscribers:2},{now,includeInsights:false}).html,/Подписчики/);
});
