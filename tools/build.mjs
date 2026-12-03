// Assemble the Node runtime and static shell from the lock-installed dependencies.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFile,glob,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));
const output=resolve(process.argv[2]??join(root,'dist'));
await mkdir(output,{recursive:true});
if ((await readdir(output)).length) throw new Error('Select an empty output directory');
await mkdir(join(output,'web'));
execFileSync(join(root,'node_modules','.bin','tsc'),['-p',join(root,'tsconfig.json'),'--noEmit','false',
  '--rewriteRelativeImportExtensions','true','--rootDir',join(root,'src'),'--outDir',join(output,'src')],{stdio:'inherit'});
for (const name of await readdir(join(root,'web'))) await copyFile(join(root,'web',name),join(output,'web',name));
await writeFile(join(output,'package.json'),'{"private":true,"type":"module"}\n');
// Keep the server-only dependency outside the public web directory. Copy the
// published runtime and its license, excluding development types and tooling.
const runtimeFiles=[
  'node_modules/@supabase/supabase-js/dist/umd/supabase.js','node_modules/@supabase/supabase-js/LICENSE',
  'node_modules/jose/package.json','node_modules/jose/LICENSE.md',
  'node_modules/postgres/package.json','node_modules/postgres/UNLICENSE',
];
for (const pattern of ['node_modules/jose/dist/webapi/**/*.js','node_modules/postgres/src/*.js']) {
  for await (const path of glob(pattern,{cwd:root})) runtimeFiles.push(path);
}
for (const path of runtimeFiles) {
  await mkdir(dirname(join(output,path)),{recursive:true});
  await copyFile(join(root,path),join(output,path));
}
const manifest={};
for (const path of ['package.json',...runtimeFiles,...(await readdir(join(output,'src'))).map(n=>'src/'+n),
  ...(await readdir(join(output,'web'))).map(n=>'web/'+n)].sort()){
  const data=await readFile(join(output,path));
  manifest[path]={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
}
await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Verified build inputs emitted to '+output);
