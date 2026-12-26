// Explicit Linux Node24 variant. Existing normal package and selectors stay intact.
import assert from 'node:assert/strict';
import {constants} from 'node:fs';
import {chmod,lstat,mkdir,open,readFile,readlink,readdir,realpath,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {packageNode} from './package.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const known=new Map([
 ['bin/npm','../lib/node_modules/npm/bin/npm-cli.js'],
 ['bin/npx','../lib/node_modules/npm/bin/npx-cli.js'],
 ['bin/corepack','../lib/node_modules/corepack/dist/corepack.js'],
]);
function wrapper(target){return `#!/bin/sh\ncase "$0" in */*) directory=\${0%/*};; *) exit 64;; esac\ndirectory=$(CDPATH= cd -P -- "$directory" && pwd -P) || exit 1\nexec "$directory/node" "$directory/${target}" "$@"\n`;}
async function boundedCopy(source,destination,expected,mode){
 const input=await open(source,constants.O_RDONLY|constants.O_NOFOLLOW);
 let output;
 try{
  const before=await input.stat();assert.ok(before.isFile()&&before.size===expected,'changed input');
  output=await open(destination,'wx',mode&0o111?0o755:0o644);let remaining=expected;const buffer=Buffer.alloc(Math.min(65536,Math.max(1,expected)));
  while(remaining){const {bytesRead}=await input.read(buffer,0,Math.min(buffer.length,remaining),null);assert.ok(bytesRead>0,'shrunk input');let offset=0;while(offset<bytesRead){const {bytesWritten}=await output.write(buffer,offset,bytesRead-offset);assert.ok(bytesWritten>0);offset+=bytesWritten;}remaining-=bytesRead;}
  assert.equal((await input.read(Buffer.alloc(1),0,1,null)).bytesRead,0,'grown input');
  const after=await input.stat();assert.ok(after.size===before.size&&after.ino===before.ino&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs,'changed input');
 }finally{await output?.close();await input.close();}
}
export async function materializeRustPayload(source,destination){
 const meta=await lstat(source);assert.ok(meta.isDirectory()&&!meta.isSymbolicLink(),'plain source required');
 const canonical=await realpath(source),parent=await realpath(path.dirname(destination));assert.ok(!parent.startsWith(canonical+path.sep)&&parent!==canonical,'output must be outside source');const inventory=[],names=new Set(),pending=[''];let bytes=0;
 while(pending.length){const relative=pending.pop(),directory=path.join(canonical,relative);for(const entry of await readdir(directory,{withFileTypes:true})){
  assert.ok(!/[\\:\x00-\x1f]/.test(entry.name),'unsupported name');const name=path.join(relative,entry.name),portable=name.split(path.sep).join('/');assert.ok(!names.has(portable.toLowerCase())&&names.size<16384,'duplicate or excess entry');names.add(portable.toLowerCase());
  const file=path.join(canonical,name),stat=await lstat(file);
  if(stat.isDirectory()){inventory.push({name,directory:true});pending.push(name);}
  else if(stat.isSymbolicLink()){
   const expected=known.get(portable);assert.ok(expected&&await readlink(file)===expected,'unsupported link');const target=path.resolve(path.dirname(file),expected);assert.ok(target.startsWith(canonical+path.sep),'escaping link');assert.ok((await lstat(target)).isFile()&&await realpath(target)===target,'nonregular link target');bytes+=Buffer.byteLength(wrapper(expected));assert.ok(bytes<=1024*1024*1024-65536,'payload budget');inventory.push({name,wrapper:expected});
  }else{assert.ok(stat.isFile(),'special entry');bytes+=stat.size;assert.ok(Number.isSafeInteger(bytes)&&bytes<=1024*1024*1024-65536,'payload budget');inventory.push({name,size:stat.size,mode:stat.mode});}
 }}
 let created=false;
 try{
  await mkdir(destination,{mode:0o755});created=true;
  for(const item of inventory.filter(i=>i.directory).sort((a,b)=>a.name.length-b.name.length))await mkdir(path.join(destination,item.name),{mode:0o755});
  for(const item of inventory.filter(i=>!i.directory)){
   const target=path.join(destination,item.name);
   if(item.wrapper)await writeFile(target,wrapper(item.wrapper),{flag:'wx',mode:0o755});
   else await boundedCopy(path.join(canonical,item.name),target,item.size,item.mode);
  }
 }catch(error){if(created)await rm(destination,{recursive:true,force:true});throw error;}
 return {entries:inventory.length,bytes,wrappers:inventory.filter(i=>i.wrapper).map(i=>i.name).sort()};
}
export async function packageRustNode(platform=process.env.TARGET_PLATFORM??process.platform,version=process.env.NODE_VERSION??'v24.15.0'){
 assert.equal(platform,'linux','variant qualifies Linux only');assert.equal(process.arch,'x64','variant qualifies x64 only');assert.equal(version,'v24.15.0','variant qualifies Node24 only');
 await packageNode(platform,version,'rust-input');
 const output=path.join(root,'output','rust-package',version,platform);await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});
 const source=path.join(root,'output','rust-input',version,platform,'payload'),payload=path.join(output,'payload');
 const result=await materializeRustPayload(source,payload);const metadata=JSON.parse(await readFile(path.join(payload,'SERVICE-LASSO-PACKAGE.json'),'utf8'));
 Object.assign(metadata,{artifactVariant:'rust-link-free-v1',linkFree:true,wrappers:result.wrappers});await writeFile(path.join(payload,'SERVICE-LASSO-PACKAGE.json'),JSON.stringify(metadata,null,2)+'\n');await chmod(path.join(payload,'SERVICE-LASSO-PACKAGE.json'),0o644);
 await mkdir(path.join(root,'dist'),{recursive:true});const archive=path.join(root,'dist',`lasso-node-${version}-${platform}-rust.tar.gz`);await rm(archive,{force:true});
 const packed=spawnSync('tar',['--format=ustar','--numeric-owner','--owner=0','--group=0','-czf',archive,'-C',payload,'.'],{stdio:'inherit',shell:false});assert.equal(packed.status,0,'variant compression failed');return {archive,payload,...result};
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(await packageRustNode()));
