// MC04-UI004-01/02. Real 059 read at the selected scope through the restricted bound route.
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';
import {isDeepStrictEqual} from 'node:util';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uiproj',['owner','viewer','other'],{socketDir,database});
const {w,admin,test,setup,bearer,verify,census,delta,OUT}=H;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const op='read_scoped_projection';
try{
  const {A,B}=await setup({A:['owner','viewer'],B:['other']});
  const grant=await A.grant('owner','ReadScopedProjection');
  const input={projection_key:'sales.daily'};
  const read=async(extra={},who='owner',scope_id=A.R,tenant_id=A.T,fields={})=>route({method:'POST',
    path:'/api/v1/workspace/'+op,authorization:await bearer(who),body:{tenant_id,scope_id,input:{...input,...extra},...fields}});
  const pre=await census(), absent=await read(), beforeMarker=delta(pre,await census());
  await H.normalMode();
  await test('MC04-UI02-R02',async(o,ok)=>{
    // Probe only the existing 038 formatter and PG types. No 069 producer or snapshot.
    const [limits]=await admin`SELECT
      api._instant(timestamptz '4714-11-24 00:00:00+00 BC') AS earliest,
      api._instant(timestamptz '1969-12-31 23:59:59.999999+00') AS before_epoch,
      api._instant(timestamptz 'epoch') AS epoch,
      api._instant(timestamptz '294276-12-31 23:59:59.999999+00') AS latest,
      9223372036854775807::bigint::text AS max_sequence`;
    o.limits=limits;
    ok(limits.earliest==='-210866803200000000'&&limits.before_epoch==='-1'&&limits.epoch==='0'&&
      limits.latest==='9224318016000000000'&&limits.max_sequence==='9223372036854775807','canonical decimal bounds');
  });
  await test('MC04-UI004-01',async(o,ok)=>{
    const before=await census();
    const [role]=await w`SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user`;
    o.role=role;ok(!role.rolsuper&&!role.rolbypassrls,'restricted login');
    for(const page_size of [undefined,1,500]){
      const r=await read(page_size===undefined?{}:{page_size});
      const [native]=await H.as('owner',q=>q`SELECT api.read_scoped_projection(${H.S('owner')},${A.T}::uuid,
        ${q.json({scope_id:A.R,...input,page_size:page_size??50})}::jsonb) AS result`);
      o[page_size??'default']=r;
      ok(r.status===200&&isDeepStrictEqual(r.body,native.result)&&isDeepStrictEqual(r.body,{
        scope_id:A.R,...input,coverage_state:'UNKNOWN',reason_key:'NO_METRIC_DEFINITION',rows:[],next_cursor:null}),
        'exact native unknown, no invented total, cursor or success receipt');
    }
    o.changed=delta(before,await census());ok(!Object.keys(o.changed).length,'no receipt, decision, audit, effect or data writes');
  });
  await test('MC04-UI004-02',async(o,ok)=>{
    const before=await census();
    o.preMarkerChanges=beforeMarker;ok(!Object.keys(beforeMarker).length,'unmarked read wrote nothing');
    for(const [label,r,status] of [
      ['absent',absent,409],['viewer',await read({},'viewer'),403],['outsider',await read({},'other'),403],
      ['scope',await read({},'owner',B.R),403],['tenant',await read({},'owner',B.R,B.T),403],
      ['badKey',await read({projection_key:'private query'}),400],['zero',await read({page_size:0}),400],
      ['large',await read({page_size:501}),400],['cursor',await read({cursor:null}),400],
      ['scopeInput',await read({scope_id:A.R}),400],['extra',await read({raw:true}),400],
      ['commandKey',await read({},'owner',A.R,A.T,{idempotency_key:'not-a-command'}),400]]){
      o[label]=r.body;
      ok(r.status===status&&!r.body.rows&&!r.body.receipt&&r.body.effect_refs.length===0,label+' denied');
    }
    ok(absent.body.reason==='ENVIRONMENT_NOT_DEMO','DEMO before dispatch');
    o.changed=delta(before,await census());ok(!Object.keys(o.changed).length,'no writes on refusal');
    await admin`UPDATE iam.authority_grant SET revoked_at=now() WHERE id=${grant}`;
    const after=await census(),refused=await read();
    o.revoked=refused;
    ok(refused.status===403&&!refused.body.rows&&!Object.keys(delta(after,await census())).length,'live grant rechecked');
  });
}catch(e){OUT.setup={status:'FAIL',observed:{error:String(e.stack).slice(0,1200)}};}
finally{process.exit(await H.finish('ui_004_postgres')?0:1);}
