const test = require('node:test');
const assert = require('node:assert/strict');
const {group} = require('../../battlepass-receipts.js');

test('amounts stack by received item, not Battlepass reward definition id', () => {
  const items = group([
    {id:1,reward_type:7,reward_settings:{count:300}},
    {id:2,reward_type:7,reward_settings:{count:500}},
    {id:3,reward_type:1,reward_settings:{count:1,lifetime_days:30}},
    {id:4,reward_type:1,reward_settings:{count:2,lifetime_days:30}},
    {id:5,reward_type:1,reward_settings:{count:1,lifetime_days:7}},
    {id:6,reward_type:8,reward_settings:{deck_id:10,count:2}},
    {id:7,reward_type:8,reward_settings:{deck_id:10,count:3}},
    {id:8,reward_type:8,reward_settings:{deck_id:11,count:1}},
    {id:9,reward_type:9,reward_settings:{card_id:100,count:2}},
    {id:10,reward_type:9,reward_settings:{card_id:101,count:1}}
  ]);
  assert.equal(items.find(i=>i.category==='lightning').amount,800);
  assert.deepEqual(items.filter(i=>i.category==='tickets').map(i=>i.amount),[3,1]);
  assert.deepEqual(items.filter(i=>i.category==='decks').map(i=>i.amount),[5,1]);
  assert.equal(items.filter(i=>i.category==='cards').length,2);
});

test('cosmetics remain individual and badge content comes from reward settings', () => {
  const frame = {id:1,reward_type:5,reward_name:'Рамка',reward_settings:{item_id:10}};
  const badge = {id:2,reward_type:2,reward_name:'Бейдж',reward_image:'/generic.png',reward_settings:{badgeId:246,name:'После уроков',icon:'/actual-badge.png'}};
  const items = group([frame,frame,badge]);
  assert.equal(items.length,3);
  assert.ok(items.every(i=>i.cosmetic));
  assert.equal(items.filter(i=>i.badge).length,1);
  assert.equal(items[2].name,'После уроков');
  assert.equal(items[2].image,'/actual-badge.png');
  assert.equal(items[2].category,'customization');
});

test('badge detection supports future reward names and explicit badge ids', () => {
  const items=group([{reward_name:'Знак сезона',reward_settings:{badge_id:999,name:'Новая эпоха',icon:'/future.png'}},{reward_name:'Season badge',reward_type:100}]);
  assert.ok(items.every(i=>i.badge));
  assert.equal(items[0].name,'Новая эпоха');
  assert.deepEqual(group(null),[]);
});
