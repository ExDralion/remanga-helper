const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {generate,root,build}=require('../scripts/build.cjs');

test('all executable release assets parse, exist, and reproduce byte for byte',()=>{
 const first=generate(),second=generate();assert.equal(first.version,'1.5.72');
 for(const [name,bytes]of first.files){
  assert.deepEqual(Buffer.from(bytes),Buffer.from(second.files.get(name)));
  assert.deepEqual(fs.readFileSync(path.join(root,name)),Buffer.from(bytes),'stale '+name);
  if(name.endsWith('.js'))new vm.Script(String(bytes),{filename:name});
 }
 const manifest=JSON.parse(first.files.get('manifest.json'));
 assert.deepEqual(manifest.content_scripts.map(s=>s.run_at),['document_start','document_idle']);
 assert.equal(manifest.content_scripts[1].js.length,1);
 assert.doesNotMatch(String(first.files.get('background.js')),/importScripts\(moduleName\)/);
 assert.match(String(first.files.get('content.js')),/ReMangaNormaRewards/);
 assert.match(String(first.files.get('content.js')),/SMBP/);
});
test('release ZIP is deterministic and contains only installable files and public instructions',()=>{
 const {unzipSync}=require('fflate');
 const archive=path.join(root,'dist','remanga-helper-1.5.72.zip');
 build({zip:true});const first=fs.readFileSync(archive);build({zip:true});
 assert.deepEqual(first,fs.readFileSync(archive));
 const entries=unzipSync(first);assert.equal(Object.keys(entries).length,13);
 const generated=generate().files;
 for(const [name,bytes]of Object.entries(entries)){
  assert.ok(generated.has(name)||['README.md','CHANGELOG.md'].includes(name),name);
  assert.deepEqual(Buffer.from(bytes),generated.has(name)?Buffer.from(generated.get(name)):fs.readFileSync(path.join(root,name)));
 }
});
test('release allowlist excludes account state, profiles, credentials, tests and development output',()=>{
 const {files}=generate();
 const allowed=/^(?:manifest\.json|(?:content(?:-early)?|background|page-hook|popup)\.js|popup\.html|images\/icon_(?:16|32|48|128)\.png)$/;
 for(const [name,bytes]of files){
  assert.match(name,allowed);
  if(name.endsWith('.png'))continue;
  const text=String(bytes);
  assert.doesNotMatch(text,/(?:ghp_|github_pat_)[A-Za-z0-9_]{20,}|Bearer\s+eyJ[A-Za-z0-9_.-]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/);
  assert.doesNotMatch(text,/[A-Z]:[\\/]+Users[\\/]+|"(?:access_token|refresh_token|sessionid)"\s*:\s*"[^"\s]+"/i);
 }
});
