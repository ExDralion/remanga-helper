'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),src=path.join(root,'src');
const read=file=>fs.readFileSync(path.join(src,file),'utf8').replace(/\r\n/g,'\n');
function safeFile(name){
  const file=path.resolve(src,name);
  if(!file.startsWith(src+path.sep)||!fs.statSync(file).isFile())throw Error('Invalid source path: '+name);
  return file;
}
function generate(){
  const manifest=JSON.parse(read('manifest.json')),pkg=require('../package.json');
  if(pkg.version!==manifest.version)throw Error('Package and manifest versions differ');
  const background=read('background.js');
  if(!background.includes(`SailorBackgroundBuild = '${manifest.version}'`))throw Error('Worker build version differs');
  const declaration=background.match(/const BOOT_MODULES = (\[[\s\S]*?\]);/);
  if(!declaration)throw Error('Worker module list missing');
  const modules=vm.runInNewContext(declaration[1]);
  for(const file of modules)safeFile(file);
  const header=`// Generated from src/ by npm run build. Version ${manifest.version}. Do not edit this bundle.\n`;
  const factories=modules.map(file=>`${JSON.stringify(file)}: function () {\n${read(file)}\n}`).join(',\n');
  const load=`const __sailorReleaseModules = {\n${factories}\n};\nfunction loadBundledModule(name) {\n  const init = __sailorReleaseModules[name];\n  if (!init) throw new Error('Missing bundled module: ' + name);\n  init();\n}\n`;
  const calls=[...background.matchAll(/importScripts\(moduleName\)/g)];
  if(calls.length!==2)throw Error('Worker import contract changed; review bundler');
  const files=new Map([['background.js',header+load+background.replaceAll('importScripts(moduleName)','loadBundledModule(moduleName)')]]);
  const groups=[];
  for(const original of manifest.content_scripts){
    const {js,...options}=original;
    const key=JSON.stringify(options);
    let group=groups.find(g=>g.key===key);
    if(!group){group={key,options,files:[]};groups.push(group);}
    group.files.push(...js);
  }
  if(groups.length!==2)throw Error('Expected early and idle content script groups');
  manifest.content_scripts=groups.map(group=>{
    const name=group.options.run_at==='document_start'?'content-early.js':'content.js';
    const code=group.files.map(file=>{safeFile(file);return `/* Source: ${file} */\n${read(file)}\n;`;}).join('\n');
    files.set(name,header+code);
    return {...group.options,js:[name]};
  });
  for(const file of ['page-hook.js','popup.html','popup.js'])files.set(file,read(file));
  const walk=dir=>{for(const item of fs.readdirSync(path.join(src,dir),{withFileTypes:true})){
    const name=path.posix.join(dir,item.name);if(item.isDirectory())walk(name);else files.set(name,fs.readFileSync(safeFile(name)));
  }};walk('images');
  files.set('manifest.json',JSON.stringify(manifest,null,2)+'\n');
  for(const [name,code]of files)if(name.endsWith('.js'))new vm.Script(String(code),{filename:name});
  return {files,version:manifest.version,modules:modules.length};
}
function build({check=false,zip=false}={}){
  const output=generate();
  for(const [name,data]of output.files){
    const file=path.join(root,name),bytes=Buffer.from(data);
    if(check){if(!fs.existsSync(file)||!fs.readFileSync(file).equals(bytes))throw Error('Stale generated file: '+name);}
    else{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);}
  }
  if(zip){
    const {zipSync}=require('fflate'),entries={};
    for(const [name,data]of output.files)entries[name]=[new Uint8Array(Buffer.from(data)),{mtime:new Date(2000,0,1)}];
    for(const name of ['README.md','CHANGELOG.md'])entries[name]=[new Uint8Array(fs.readFileSync(path.join(root,name))),{mtime:new Date(2000,0,1)}];
    fs.mkdirSync(path.join(root,'dist'),{recursive:true});
    fs.writeFileSync(path.join(root,'dist',`remanga-helper-${output.version}.zip`),zipSync(entries,{level:9}));
  }
  console.log(`${check?'Verified':'Built'} ${output.version}: ${output.modules} worker modules, ${output.files.size} extension files${zip?', clean ZIP in dist/':''}`);
  return output;
}
module.exports={root,src,generate,build};
if(require.main===module)build({check:process.argv.includes('--check'),zip:process.argv.includes('--zip')});
