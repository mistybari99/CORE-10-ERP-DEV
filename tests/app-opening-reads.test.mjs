// What a page needs of a company before it can draw it, in one request: the catalog carries the answers of hierarchy and status when it is asked to (body.reads). Checked here:
//   * each answer is what the read gives when it is called alone, body and refusal; one refusal hides neither the other answer nor the catalog;
//   * a read that is not listed here is refused and never run; without `reads` the catalog is what it was, and runs nothing;
//   * no other read, no command and no other field goes this way; nobody reads a company that is not theirs.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {uiHarness} from '../ui/tests/lib-ui.mjs';
import {createWorkspaceConsole} from '../src/workspace-console-postgres.ts';
import {createWorkspaceConsoleRoute} from '../src/workspace-console-route.ts';

const place={tenant_id:'10000000-0000-4000-8000-000000000001',scope_id:'10000000-0000-4000-8000-000000000002'},BOTH=['hierarchy','status'];
const refused={code:'held',reason:'NOT_RELEASED',effect_refs:[]};
const at=(route,authorization='synthetic')=>(op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization,body});
if (process.argv.length===2) {
  test('The catalog carries the two opening reads when it is asked to, and nothing else',async()=>{
    const ran=[];let fail=null;
    const deps={read:async(op,...rest)=>{ran.push([op,...rest]);if(fail===op)throw Object.assign(new Error('authority held'),{code:'42501'});return {rows:[op]};},command:async()=>assert.fail('no command')};
    const post=at(createWorkspaceConsoleRoute(deps)),plain=await post('catalog',place);
    assert.deepEqual([plain.status,Object.hasOwn(plain.body,'reads'),ran],[200,false,[]]);
    const both=await post('catalog',{...place,reads:BOTH}),{reads,...rest}=both.body;
    assert.deepEqual(rest,plain.body);
    assert.deepEqual(reads,{hierarchy:{status:200,body:{rows:['hierarchy']}},status:{status:200,body:{rows:['status']}}});
    assert.deepEqual(ran,BOTH.map(op=>[op,'synthetic',place.tenant_id,place.scope_id,{}]));
    fail='status';
    const one=await post('catalog',{...place,reads:BOTH});
    assert.deepEqual([one.status,one.body.reads.hierarchy.status,one.body.reads.status],[200,200,await post('status',place)]);assert.equal(one.body.reads.status.status,403);

    ran.length=0;
    for(const reads of [[],'status',['status','status'],['reviews'],['status','reviews'],['catalog'],['create_site'],[null],[['status']],{0:'status',length:1},null])
      assert.equal((await post('catalog',{...place,reads})).status,400,JSON.stringify(reads));
    for(const more of [{input:{}},{idempotency_key:'k'},{reads:['status'],input:{}},{reads:undefined}])assert.equal((await post('catalog',{...place,...more})).status,400,JSON.stringify(more));
    assert.equal((await post('status',{...place,reads:['hierarchy']})).status,400,'only the catalog');
    // what is not listed here is not run
    for(const visibility of ['BUILT','RELEASED_ONLY']){
      const probe=async()=>new Set(['hierarchy']),listed=at(createWorkspaceConsoleRoute({...deps,visibility,built:probe,released:probe}));
      const {body}=await listed('catalog',{...place,reads:BOTH});
      assert.deepEqual([body.reads.hierarchy.status,body.reads.status],[200,await listed('status',place)],visibility);assert.deepEqual(body.reads.status.body,refused);
    }
    assert.deepEqual([...new Set(ran.map(r=>r[0]))],['hierarchy']);
  });
  test('In the database each answer is the one the read gives alone, for whoever asks',()=>{
    assert.deepEqual(JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-opening-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_opening')
        psql(run_pg.migration_sql(Path('migrations')),db='app_opening')
        subprocess.run(['node','tests/app-opening-reads.test.mjs',str(sock),'app_opening'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'})),{opening:'pass'});
  });
} else {
  const H=await uiHarness('or',['owner','clerk','outsider'],{socketDir:process.argv[2],database:process.argv[3]});
  try {
    const {A,B}=await H.setup({A:['owner','clerk'],B:['outsider']}),route=createWorkspaceConsoleRoute(createWorkspaceConsole(H.w,H.verify,{visibility:'BUILT'}));
    await A.grant('owner','CreateSite');   // hierarchy is for who has work there; the clerk has none yet
    // the time of the answer is its own
    const still=x=>JSON.parse(JSON.stringify(x,(k,v)=>k==='as_of'?'now':v)),seen={};
    for(const who of ['owner','clerk','outsider'])for(const W of [A,B]){
      const post=at(route,await H.bearer(who)),body={tenant_id:W.T,scope_id:W.R},{body:{reads}}=await post('catalog',{...body,reads:BOTH});
      for(const op of BOTH)assert.deepEqual(still(reads[op]),still(await post(op,body)),who+' '+op);
      seen[who+(W===A?'A':'B')]=BOTH.map(op=>reads[op].status);
    }
    assert.deepEqual([seen.outsiderA,seen.ownerB,seen.clerkB],Array(3).fill([403,403]));assert.deepEqual([seen.ownerA,seen.clerkA],[[200,200],[403,200]]);
    assert.equal((await at(route,'Bearer nobody')('catalog',{tenant_id:A.T,scope_id:A.R,reads:BOTH})).status,401);
    console.log(JSON.stringify({opening:'pass'}));
  } finally {await H.w.end();await H.admin.end();}
}
