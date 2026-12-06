const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {chromium}=require('playwright-core');
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const env={...process.env,REMANGA_TEST_BROWSER:process.env.REMANGA_TEST_BROWSER||(process.platform==='win32'&&fs.existsSync(edge)?edge:chromium.executablePath())};
for(const name of ['norma-rewards','norma-progress','interface-layout','deck-sniper-ui','notification-ui','inventory-card-detail','inventory-view','battlepass-task-claims','battlepass-settings','pack-preview','guild-page']){
 const file=path.join(__dirname,'../src/tests/smoke',name+'.smoke.cjs');if(!fs.existsSync(file))continue;
 const result=spawnSync(process.execPath,[file],{env,stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);
}
