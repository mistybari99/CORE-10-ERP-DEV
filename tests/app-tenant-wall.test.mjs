// Card #200: nobody of another workspace reads or writes anything here. Every function of schema api that the application may call and that names a
// workspace is found in the catalog, so a new one is tried without being added to a list. The owner of workspace B, who holds every right there,
// calls each of them for workspace A, once with ids that exist nowhere and once with every other value left out, as the restricted application login, in a throwaway synthetic database:
//   * it is refused, or it is one of three questions whose answer is "no";
//   * nothing at all is written.
// Such a request is often refused for its shape, before authority is asked. The same wall with real, valid requests is tried by every suite of B04
// and B05 before it ends (tests/lib-b04.mjs, TENANT-WALL). Not here: functions that name no workspace (platform, sign-in).
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';

if (process.argv.length===2) {
  test('The owner of another workspace is refused by every function, and nothing is written',()=>{
    const result=JSON.parse(execFileSync('python3',['-c',String.raw`
import sys, subprocess, tempfile
from pathlib import Path
sys.path.insert(0,'ui/tests')
import run_pg
with tempfile.TemporaryDirectory(prefix='core10-wall-') as tmp:
    sock=Path(tmp)/'socket'
    sock.mkdir()
    cid,psql=run_pg.start(sock)
    try:
        psql('CREATE DATABASE app_wall')
        psql(run_pg.migration_sql(Path('migrations')),db='app_wall')
        subprocess.run(['node','tests/app-tenant-wall.test.mjs','local',str(sock),'app_wall'],check=True)
    finally:
        subprocess.run([*run_pg.docker,'stop',cid],check=True,stdout=subprocess.DEVNULL,env=run_pg.env)
`],{encoding:'utf8'}));
    assert.equal(result.tenant_wall,'pass');
  });
} else {
  await exercise();
}

async function exercise() {
  const {harness,uuid,fmt}=await import('./lib-b04.mjs');
  const H=await harness('tw',['far']),{admin,as,S,census,delta}=H;
  const {a:A,b:B}=await H.setup({a:['owner'],b:['far']});
  await H.normalMode();
  for(const {k} of await admin`SELECT action_key AS k FROM iam.grantable_action WHERE state='SUPPORTED'`)await B.grant('far',k);
  const all=await admin`SELECT p.proname AS name, p.proargnames[1:p.pronargs] AS args,
      ARRAY(SELECT format_type(t,NULL) FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY u(t,o) ORDER BY o) AS types
    FROM pg_proc p WHERE p.pronamespace='api'::regnamespace AND has_function_privilege('c10_app_writer',p.oid,'EXECUTE') ORDER BY p.proname, p.oid`;
  const EMPTY={uuid:()=>`'${uuid()}'`,text:()=>"'x'",jsonb:()=>"'{}'",boolean:()=>'false',integer:()=>'1',bigint:()=>'1',numeric:()=>'1','timestamp with time zone':()=>'now()'};
  const call=(who,f,out=false)=>as(who,tx=>tx.unsafe(`SELECT * FROM api.${f.name}(${f.args.map((name,i)=>{const type=f.types[i];
    return (name==='p_subject'?`'${S(who)}'`:name==='p_tenant'?`'${A.T}'`:name==='p_scope'?`'${A.R}'`:out?'NULL':type.endsWith('[]')?"'{}'":EMPTY[type]?.()??'NULL')+'::'+type;}).join(',')})`));
  const REFUSED=['42501','23514','22023','55000','C1E01'];
  const NO={root_membership:r=>r.length===0,support_access:r=>r.length===1&&r[0].allowed===false,direct_root_deny_basis:r=>r.length===1&&r[0].direct_root_deny_basis===null};
  await H.test('TW-01',async(o,ok)=>{
    const named=all.filter(f=>f.args?.includes('p_tenant')),before=await census();o.functions=named.length;
    ok(named.length>200,'the functions that name a workspace are found');
    for(const f of named)for(const out of [false,true]){let answer;
      try{const rows=await call('far',f,out);answer=NO[f.name]?.(rows)?null:'answered with '+rows.length+' rows';}
      catch(e){answer=REFUSED.includes(e.code)?null:fmt(e);}
      ok(answer===null,f.name+(out?' (left out): ':': ')+answer);}
    o.written=delta(before,await census());ok(Object.keys(o.written).length===0,'nothing is written');
  });
  // the same call by the person whose workspace it is: the empty values are not what stops the other one
  await H.test('TW-02',async(o,ok)=>{
    const f=all.find(x=>x.name==='ui_work_context'),mine=await call('owner',f);o.mine=mine.length;ok(mine.length>0,'the owner of the workspace reads it');
    const theirs=await call('far',f).then(()=>'read',fmt);o.theirs=theirs;ok(theirs==='42501:authority held','the owner of the other one does not');
  });
  await H.finish('tenant_wall');
}
