const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../../content.js','utf8');

test('first state renders the launcher with real auto-norm reconciliation and no page timer', async () => {
 for (const enabled of [false, true]) {
  const snapshot = { settings: { normaAuto: enabled }, activeTab: 'chapters' };
  let renders = 0, registrations = 0;
  const ctx = vm.createContext({state:null,contextLost:false,console,
   refreshSequence:0,appliedRefreshSequence:0,settingsControls:null,helperThemeOverride:'',lastStateFingerprint:'',
   localNavigationStarted:true,localTab:'chapters',panelOpen:false,interfaceRenderPending:false,
   send:async action=>{if(action==='rh_norma_auto_tick'){registrations++;return {};}return structuredClone(snapshot);},
   rememberNavigationTab(){},syncOpenPackChoices(){},syncModalState(){},syncCardDropNotice(){},
   isInteracting:()=>false,shadow:{querySelector:()=>renders?{}:null},
   render(){renders++;},applyPremiumCustomization(){}
  });
  const start = source.indexOf('  function startNormaAuto()');
  const end = source.indexOf('  async function runLikesAction()', start);
  vm.runInContext(source.slice(start,end) +
   source.slice(source.indexOf('  async function refreshState('),source.indexOf('  function syncModalState(')) +
   ';this.refresh=refreshState;',ctx);
  await ctx.refresh();
  assert.equal(renders,1,'initial snapshot must reach launcher rendering');
  await ctx.refresh();await ctx.refresh();
  assert.equal(registrations,enabled?1:0,'unchanged polling must not repeatedly check the server');
  snapshot.settings.normaAuto=false;await ctx.refresh();
  snapshot.settings.normaAuto=true;await ctx.refresh();
  assert.equal(registrations,enabled?2:1,'reenabling registers with the worker again');
 }
});
test('running chapters keep local progress polling without reloading billing every 3.5 seconds or while closed',async()=>{
 let clock=100000,serverChecks=0,localChecks=0;
 const state={settings:{},running:{type:'lightning'}};
 const ctx=vm.createContext({Date:{now:()=>clock},state,refreshSequence:0,appliedRefreshSequence:0,
  settingsControls:null,helperThemeOverride:'',lastStateFingerprint:JSON.stringify(state),localNavigationStarted:true,
  localTab:'chapters',panelOpen:true,lastLightningFetch:0,lastLikeFetch:0,interfaceRenderPending:false,
  send:async()=>{localChecks++;return structuredClone(state);},rememberNavigationTab(){},normaReconcileAuto(){},
  syncOpenPackChoices(){},syncModalState(){},syncCardDropNotice(){},isInteracting:()=>false,shadow:{querySelector:()=>({})},
  render(){},applyPremiumCustomization(){},refreshLightningStatus:()=>{serverChecks++;}
 });
 vm.runInContext(source.slice(source.indexOf('  async function refreshState('),source.indexOf('  function syncModalState('))+';this.refresh=refreshState;',ctx);
 await ctx.refresh();assert.equal(serverChecks,1);
 for(let n=0;n<4;n++){clock+=3500;await ctx.refresh();}assert.equal(serverChecks,1);assert.equal(localChecks,5);
 clock+=3500;await ctx.refresh();assert.equal(serverChecks,2);
 ctx.panelOpen=false;clock+=60000;await ctx.refresh();assert.equal(serverChecks,2);assert.equal(localChecks,7);
});
