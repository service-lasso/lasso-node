import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,lstat,symlink,rm,open} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import {materializeRustPayload,packageRustNode} from './package-rust.mjs';
const linux={skip:process.platform!=='linux'};
async function source(root){const s=path.join(root,'source');await mkdir(path.join(s,'bin'),{recursive:true});await mkdir(path.join(s,'lib/node_modules/npm/bin'),{recursive:true});await writeFile(path.join(s,'bin/node'),'#!/bin/sh\nprintf "%s\\n" "$PWD"\nprintf "%s\\n" "$@"\n',{mode:0o755});await writeFile(path.join(s,'lib/node_modules/npm/bin/npm-cli.js'),'fixture');return s;}
test('variant wrappers preserve cwd and arguments with empty PATH after relocation',linux,async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'node rust wrappers '));try{
  const s=await source(root);await symlink('../lib/node_modules/npm/bin/npm-cli.js',path.join(s,'bin/npm'));const output=path.join(root,'relocated bundle');
  const metadata=await materializeRustPayload(s,output);assert.deepEqual(metadata.wrappers,['bin/npm']);assert.ok((await lstat(path.join(s,'bin/npm'))).isSymbolicLink());assert.ok((await lstat(path.join(output,'bin/npm'))).isFile());
  const cwd=path.join(root,'project with spaces');await mkdir(cwd);const args=['argument with spaces','$(no-execution);|','quote"'];
  const result=spawnSync(path.join(output,'bin/npm'),args,{cwd,env:{PATH:''},encoding:'utf8',timeout:5000});assert.ifError(result.error);assert.equal(result.status,0,result.stderr);const rows=result.stdout.trimEnd().split('\n');assert.equal(rows[0],cwd);assert.equal(path.resolve(rows[1]),path.join(output,'lib/node_modules/npm/bin/npm-cli.js'));assert.deepEqual(rows.slice(2),args);
  assert.equal(await readFile(path.join(s,'lib/node_modules/npm/bin/npm-cli.js'),'utf8'),'fixture');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('unknown, escaping, absolute, broken and indirect links refuse before output',linux,async t=>{
 for(const kind of ['unknown','escaping','absolute','broken','indirect'])await t.test(kind,async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'node-rust-refusal-'));try{const s=await source(root),output=path.join(root,'output');let target='../lib/node_modules/npm/bin/npm-cli.js',name='npm';
   if(kind==='unknown')name='other';if(kind==='escaping')target='../../foreign';if(kind==='absolute')target=path.join(s,'lib/node_modules/npm/bin/npm-cli.js');if(kind==='broken')await rm(path.join(s,'lib/node_modules/npm/bin/npm-cli.js'));if(kind==='indirect'){await rm(path.join(s,'lib/node_modules/npm/bin/npm-cli.js'));await symlink('missing',path.join(s,'lib/node_modules/npm/bin/npm-cli.js'));}
   await symlink(target,path.join(s,'bin',name));await assert.rejects(()=>materializeRustPayload(s,output));await assert.rejects(()=>lstat(output),{code:'ENOENT'});
  }finally{await rm(root,{recursive:true,force:true});}
 });
});
test('existing destination, source overlap, portable collision and oversized file refuse',linux,async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'node-rust-bounds-'));try{
  const s=await source(root),output=path.join(root,'output');await mkdir(output);await writeFile(path.join(output,'foreign'),'kept');await assert.rejects(()=>materializeRustPayload(s,output));assert.equal(await readFile(path.join(output,'foreign'),'utf8'),'kept');
  await assert.rejects(()=>materializeRustPayload(s,path.join(s,'nested')));
  await writeFile(path.join(s,'A'),'a');await writeFile(path.join(s,'a'),'b');await assert.rejects(()=>materializeRustPayload(s,path.join(root,'collision')));await rm(path.join(s,'A'));await rm(path.join(s,'a'));
  const huge=await open(path.join(s,'huge'),'wx');await huge.truncate(1024*1024*1024);await huge.close();await assert.rejects(()=>materializeRustPayload(s,path.join(root,'oversized')),/budget/);await assert.rejects(()=>lstat(path.join(root,'oversized')),{code:'ENOENT'});
 }finally{await rm(root,{recursive:true,force:true});}
});
test('variant has explicit Linux Node24 boundary',async()=>{await assert.rejects(()=>packageRustNode('win32','v24.15.0'));await assert.rejects(()=>packageRustNode('linux','v22.23.3'));});
