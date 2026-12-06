const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(`${__dirname}/../../content.js`, 'utf8');

test('confirmed Battlepass identity finishes navigation without waiting for a hovered menu tooltip',async()=>{
  const calls=[];
  const context=vm.createContext({ownedViewSequence:0,inventoryIdentityPending:true,bpIdentityError:'',localTab:'battlepass',
    getMyUserId:async()=>7,render:(preserveScroll,background)=>calls.push({pending:context.inventoryIdentityPending,preserveScroll,background}),
    mountBattlepass:async()=>calls.push('mount'),showError:()=>{throw Error('Unexpected failure');}});
  const begin=source.indexOf('  async function enterOwnedView('),end=source.indexOf('  async function peopleSearch(',begin);
  vm.runInContext(source.slice(begin,end),context);await context.enterOwnedView('battlepass');
  assert.deepEqual(calls,[{pending:false,preserveScroll:false,background:undefined},'mount']);
});

test('an account-check failure renders a recoverable Battlepass view after clearing the pending flag', async () => {
  const begin = source.indexOf('  async function enterOwnedView('), end = source.indexOf('  async function peopleSearch(', begin);
  const context = vm.createContext({
    ownedViewSequence: 0, inventoryIdentityPending: false, bpIdentityError: '', localTab: 'battlepass',
    getMyUserId: async () => { throw Error('HTTP 404'); },
    renders: [], render: () => {}, showError: () => { throw Error('Must use the inline error view'); }
  });
  context.render = () => context.renders.push({ pending: context.inventoryIdentityPending, error: context.bpIdentityError });
  vm.runInContext(source.slice(begin, end), context);
  await context.enterOwnedView('battlepass');
  assert.equal(context.inventoryIdentityPending, false);
  assert.equal(context.bpIdentityError, 'HTTP 404');
  assert.deepEqual(context.renders, [{ pending: false, error: 'HTTP 404' }]);
});

test('unconfirmed Battlepass identity shows loading or escaped retry UI without an account-data host', () => {
  const begin = source.indexOf('  function battlepassTab()'), end = source.indexOf('  function syncBattlepassSubtabsVisibility(', begin);
  const context = vm.createContext({
    bpSubTab: 'tasks', bpIdentityError: '', inventoryIdentityPending: true,
    escapeHtml: value => String(value).replace(/</g, '&lt;').replace(/>/g, '&gt;')
  });
  vm.runInContext(source.slice(begin, end), context);
  assert.match(context.battlepassTab(), /Проверяю текущий аккаунт/);
  assert.doesNotMatch(context.battlepassTab(), /bp-host-slot/);
  context.inventoryIdentityPending = false; context.bpIdentityError = '404 <html>';
  const error = context.battlepassTab();
  assert.match(error, /bp-retry-identity/);
  assert.match(error, /404 &lt;html&gt;/);
  assert.doesNotMatch(error, /bp-host-slot/);
  context.bpIdentityError = '';
  assert.match(context.battlepassTab(), /bp-host-slot/);
});

test('the complete Battlepass subtab strip stays hidden until participation is explicitly confirmed', () => {
  const node=()=>({hidden:false,style:{display:'',setProperty(_key,value){this.display=value;},removeProperty(){this.display='';}}});
  const strip=node(),buttons=[node(),node(),node()];
  const context=vm.createContext({inventoryIdentityPending:false,bpIdentityError:'',bpHostEl:{dataset:{}},shadow:{querySelector:()=>strip,querySelectorAll:()=>buttons}});
  const begin=source.indexOf('  function syncBattlepassSubtabsVisibility('),end=source.indexOf('  function battlepassHostIsUnavailable()',begin);
  vm.runInContext(source.slice(begin,end),context);
  for(const registration of [undefined,'true']){
    context.bpHostEl.dataset.registration=registration;context.syncBattlepassSubtabsVisibility(false);
    assert.equal(strip.hidden,true);assert.ok(buttons.every(b=>b.hidden&&b.style.display==='none'));
  }
  context.bpHostEl.dataset.registration='false';context.syncBattlepassSubtabsVisibility(false);
  assert.equal(strip.hidden,false);assert.ok(buttons.every(b=>!b.hidden&&b.style.display===''));
  context.syncBattlepassSubtabsVisibility(true);assert.equal(strip.hidden,true);
  context.inventoryIdentityPending=true;context.syncBattlepassSubtabsVisibility(false);assert.equal(strip.hidden,true);
});
