'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core'),{unzipSync}=require('fflate');
const {build,root}=require('../scripts/build.cjs');
(async()=>{
 const {version}=build({zip:true});
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'remanga-release-'));
 let context;
 try{
  const extension=path.join(temp,'extension');fs.mkdirSync(extension);
  const entries=unzipSync(fs.readFileSync(path.join(root,'dist',`remanga-helper-${version}.zip`)));
  const names=Object.keys(entries);
  assert.equal(names.length,13);
  for(const [name,bytes]of Object.entries(entries)){
   assert.match(name,/^(manifest\.json|(?:content(?:-early)?|background|page-hook|popup)\.js|popup\.html|README\.md|CHANGELOG\.md|images\/icon_(16|32|48|128)\.png)$/);
   const file=path.resolve(extension,name);assert.ok(file.startsWith(extension+path.sep));
   fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);
  }
  context=await chromium.launchPersistentContext(path.join(temp,'profile'),{
   headless:true,channel:'chromium',...(process.env.REMANGA_TEST_BROWSER?{executablePath:process.env.REMANGA_TEST_BROWSER}:{}),viewport:{width:1300,height:900},
   args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]
  });
  const requests=[],errors=[];
  await context.route('**/*',route=>{
   const request=route.request(),url=request.url();requests.push({url,method:request.method()});
   if(url==='https://remanga.org/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><title>ReManga fixture</title></head><body><h1>Isolated fixture</h1></body></html>'});
   if(url.includes('/api/'))return route.fulfill({status:401,contentType:'application/json',body:'{"detail":"Not authenticated"}'});
   return route.abort();
  });
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
  const id=new URL(worker.url()).host;
  const boot=await worker.evaluate(()=>({version:chrome.runtime.getManifest().version,report:globalThis.SailorBootReport,build:globalThis.SailorBackgroundBuild}));
  assert.equal(boot.version,version);assert.equal(boot.build,version);
  assert.equal(boot.report.length,34);assert.ok(boot.report.every(row=>row.ok),JSON.stringify(boot.report));
  const popup=await context.newPage();popup.on('pageerror',e=>errors.push(e.message));
  await popup.goto(`chrome-extension://${id}/popup.html`);
  const response=await popup.evaluate(()=>chrome.runtime.sendMessage({action:'rh_get_state'}));
  assert.equal(response.ok,true);
  const state=response.data;
  assert.equal(state.running,null);assert.equal(Number(state.lightning.userId||0),0);
  assert.equal(state.pendingCommentDeletes.length,0);assert.equal(state.likeHistory.length,0);
  assert.equal(state.settings.selectedDeckId,'');assert.equal(state.settings.normaAutoBg,false);
  const p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));
  const cd=await context.newCDPSession(p);await cd.send('Runtime.enable');
  cd.on('Runtime.exceptionThrown',e=>errors.push(e.exceptionDetails.exception?.description||e.exceptionDetails.text));
  await p.goto('https://remanga.org/');
  const host=p.locator('#sailorm-remanga-helper-root');await host.locator('[data-action="toggle"]').click();
  await host.locator('.ui-version').waitFor();
  assert.match(await host.locator('.ui-version').innerText(),new RegExp(version.replaceAll('.','\\.')));
  assert.match(await host.locator('.main-scroll').innerText(),/Награда за норму|Баланс молний/);
  await p.waitForTimeout(1200);
  assert.deepEqual(errors,[]);
  assert.ok(requests.every(r=>['GET','HEAD','OPTIONS'].includes(r.method)),'No account mutations during clean boot');
  const report={version,archiveEntries:names.length,workerModules:boot.report.length,cleanState:true,errors,requests:requests.length};
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
  fs.writeFileSync(path.join(root,'artifacts/extension-smoke.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
 }finally{
  await context?.close();
  if(path.dirname(temp)===os.tmpdir()&&path.basename(temp).startsWith('remanga-release-'))fs.rmSync(temp,{recursive:true,force:true});
 }
})().catch(error=>{console.error(error);process.exitCode=1});
