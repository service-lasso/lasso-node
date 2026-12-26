// Variant qualification only; publication and default selection remain owner-held.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {packageNode} from './package.mjs';
import {packageRustNode} from './package-rust.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=data=>createHash('sha256').update(data).digest('hex');
const service=hash(await readFile(path.join(root,'service.json')));
const normal=await packageNode('linux','v24.15.0'),before=hash(await readFile(normal));
const variant=await packageRustNode('linux','v24.15.0');
assert.equal(hash(await readFile(normal)),before,'normal artifact changed');assert.equal(hash(await readFile(path.join(root,'service.json'))),service,'default service changed');
const receipt={qualified:false,scope:'linux-x64-node24-rust-variant',normal:{path:normal,sha256:before},variant:{path:variant.archive,sha256:hash(await readFile(variant.archive))},serviceSha256:service,wrappers:variant.wrappers,publication:false,defaultChanged:false};
await mkdir(path.join(root,'output'),{recursive:true});await writeFile(path.join(root,'output/rust-variant-pins.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
