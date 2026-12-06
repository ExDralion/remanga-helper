const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {root,generate,build}=require('./build.cjs');
let count=0;
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){
  const file=path.join(dir,e.name);if(e.isDirectory()){if(!['node_modules','.git','artifacts','dist'].includes(e.name))walk(file);}
  else if(/\.(?:js|cjs)$/.test(e.name)){new vm.Script(fs.readFileSync(file,'utf8'),{filename:file});count++;}
}}
walk(root);build({check:true});
const {files}=generate(),manifest=JSON.parse(files.get('manifest.json'));
const resources=[manifest.background.service_worker,manifest.action.default_popup,...Object.values(manifest.icons),
  ...manifest.content_scripts.flatMap(s=>s.js),...manifest.web_accessible_resources.flatMap(s=>s.resources)];
for(const file of resources)if(!files.has(file))throw Error('Manifest file missing from release: '+file);
const html=String(files.get(manifest.action.default_popup));
for(const match of html.matchAll(/<script[^>]+src=["']([^"']+)["']/g))if(!files.has(match[1]))throw Error('Popup script missing: '+match[1]);
console.log(`${count} scripts parsed; manifest and popup resource paths verified.`);
