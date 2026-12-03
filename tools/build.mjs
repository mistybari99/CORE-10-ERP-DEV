// Emit only deterministic JS and static shell assets. No network or services.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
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
const manifest={};
for (const path of ['package.json',...(await readdir(join(output,'src'))).map(n=>'src/'+n),
  ...(await readdir(join(output,'web'))).map(n=>'web/'+n)].sort()){
  const data=await readFile(join(output,path));
  manifest[path]={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')};
}
await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Verified build inputs emitted to '+output);
