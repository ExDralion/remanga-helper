const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'content.js'), 'utf8');
const backgroundSource = fs.readFileSync(path.join(__dirname, '..', '..', 'background.js'), 'utf8');

function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing section start: ${start}`);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return source.slice(from, to);
}

test('dust catalog shares one in-flight request instead of scheduling a render loop', () => {
  const loader = section('async function loadMurimPools', '// Набор шаблонов');
  assert.match(loader, /if \(murimPoolsPromise\) return murimPoolsPromise/);
  assert.match(loader, /murimPoolsPromise = \(async \(\) =>/);
  assert.doesNotMatch(loader, /if \(murimPoolsLoading\) return murimPools/);

  const viewStart = section('function murimDustView', '// Распыл конкретного набора');
  assert.match(viewStart, /if \(!murimPools && !murimPoolsPromise\)/);
});

test('dust grid never autoplays video and renders cards in bounded pages', () => {
  const cover = section('function murimDustCover', 'function murimDustView');
  assert.doesNotMatch(cover, /<video/i);
  assert.match(cover, /\.webm/);

  const view = section('function murimDustView', '// Распыл конкретного набора');
  assert.match(view, /sorted\.slice\(0, visibleCount\)/);
  assert.match(view, /data-murim-dust-more/);
  assert.match(view, /murimDustCover\(c\.cover, c\.rank\)/);
  assert.doesNotMatch(view, /vpCover\(c\.cover\)/);
});

test('single dust checkbox does not rebuild the complete media grid', () => {
  const handlers = section("for (const cb of shadow.querySelectorAll('[data-murim-dust-card]'))", '// Быстрая отметка карт пака');
  assert.match(handlers, /classList\.toggle\('sel', cb\.checked\)/);
  assert.doesNotMatch(handlers, /render\(true\)/);
});

test('enhancement cards are protected from dust before the server request', () => {
  const protection = section('function murimHardProtect', '// Имеющиеся карты');
  assert.match(protection, /murimEnhanceProtectedIds/);

  const handlers = section("for (const button of shadow.querySelectorAll('[data-murim-enhance]'))", "bindAction('murim-clear-log'");
  const saveAt = handlers.indexOf("send('rh_save_settings'");
  const enhanceAt = handlers.indexOf("send('rh_murim_server_enhance'");
  assert.ok(saveAt >= 0 && enhanceAt > saveAt, 'protection must be saved before enhancement');
  assert.doesNotMatch(handlers, /dust|delete-card/i);
});

test('automatic Murim mutations have a single service-worker owner', () => {
  assert.doesNotMatch(source, /if \(d\[MURIM_STORE_KEY\]\) startMurimAuto\(\)/);
  const sync = section('function murimSyncAuto', '// Сверка после загрузки state');
  assert.match(sync, /stopMurimAuto\(\)/);
  assert.match(sync, /stopMurimPvpLoop\(\)/);
  assert.match(sync, /rh_murim_server_configure/);
  assert.doesNotMatch(backgroundSource, /chrome\.alarms\.create\(MURIM_ALARM/);
  assert.match(backgroundSource, /clearMurimAlarm\(\)/);
});

test('manual squad button uses the smart persisted worker planner', () => {
  const view = section('function murimSmartSquad', 'function murimEnhanceView');
  assert.match(view, /SailorMurimSkills\?\.arrangeSquad/);
  assert.match(view, /SKILL_TABLE/);
  assert.match(view, /murim-skill-priority/);
  assert.match(view, /Умно собрать отряд/);
  assert.match(view, /smartIds\.every/);

  const handlers = section("bindAction('murim-squad'", "bindAction('murim-catacombs-now'");
  assert.match(handlers, /runMurimServer\(\{ autoSquad: true \}\)/);
  assert.match(handlers, /squad\.complete/);
  assert.doesNotMatch(handlers, /murimAutoSquad/);
});
