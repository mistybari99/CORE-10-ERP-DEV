// UI-002. Fresh synthetic UI world, real application LOGIN, bound provider subject, 055 through the route.
import {uiHarness,uuid} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uicfg',['owner','viewer','other'],{socketDir,database});
const {w,admin,test,setup,bearer,verify,census,delta,key,OUT}=H;
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const op='resolve_effective_configuration';
try{
  const {A,B}=await setup({A:['owner','viewer'],B:['other']});
  const base={tenant_id:A.T,scope_id:A.R};
  for(const action of ['ResolveEffectiveConfiguration','DefineAttribute'])await A.grant('owner',action);
  const resolve=(input,who='owner',scope=A.R,tenant=A.T)=>call(who,op,{tenant_id:tenant,scope_id:scope,input});
  const as_of=new Date().toISOString();
  const generic={setting_key:'sales.price',selectors:[],as_of};
  const unverified=await resolve(generic);
  await H.normalMode();
  await H.demoMarker();
  const {business}=await H.profileCatalog(A,'uicfg');
  const [{id:sc}]=await admin`SELECT id FROM iam.scope_registry WHERE tenant_id=${A.T} AND business_id=${business} AND scope_kind='BUSINESS'`;
  // Same exact-scope fixture as tests/b02-configuration-engine-postgres.mjs grantAt.
  await admin`INSERT INTO iam.authority_grant (id,tenant_id,version,created_at,updated_at,membership_id,action_key,scope_id,parent_grant_id,amount_cap,valid_from,valid_to,revoked_at,effect)
    VALUES (${uuid()},${A.T},1,${A.vf},${A.vf},${A.m.owner},'ResolveEffectiveConfiguration',${sc},NULL,NULL,${A.vf},NULL,NULL,'ALLOW')`;
  const effective_from=new Date(Date.now()+500).toISOString();
  const def=await call('owner','define_attribute',{...base,input:{entity_kind:'mdm.party',attribute_key:'grade',value_type:'ENUM',
    allowed_values:['A','B'],sensitivity:'internal',effective_from},idempotency_key:key('def')});
  const ref=def.body.receipt.attribute_schema_id;
  const attr={kind:'attribute_key',record_ref:ref}, entity={kind:'entity_kind',record_ref:ref};
  const input={setting_key:'attribute.schema',selectors:[attr],as_of:effective_from};
  const tracking={setting_key:'tracking.dimension',selectors:[{kind:'dimension',record_ref:uuid()}],as_of};
  const unchanged=async(c,o,ok)=>{o.changed=delta(c,await census());ok(!Object.keys(o.changed).length,'no persisted writes or receipts');};

  await test('MC04-UI002-01',async(o,ok)=>{
    const c=await census();
    const [role]=await w`SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user`;
    o.role=role;ok(!role.rolsuper&&!role.rolbypassrls,'real restricted login');
    const r=await resolve(input);o.current=r.body;
    const [native]=await H.as('owner',q=>q`SELECT api.resolve_effective_configuration(${H.S('owner')},${A.T}::uuid,'attribute.schema',
      ${q.json({scope_ref:A.R,selectors:[attr]})}::jsonb,${effective_from}::timestamptz,'CURRENT',NULL) AS result`);
    const row=r.body.rows?.[0];
    ok(r.status===200&&row?.state==='ACTIVE'&&row.effective_value_ref===ref&&row.origin_scope_ref===A.R,'actual definition at the boundary');
    ok(row&&Object.keys(native.result).every(k=>JSON.stringify(row[k])===JSON.stringify(native.result[k]))&&
      Object.keys(row).length===Object.keys(native.result).length,'exact 055 projection, no extra data');
    const pair=await resolve({...input,selectors:[entity,attr]},'owner',sc);
    o.pair=pair.body;ok(pair.body.rows?.[0]?.state==='INHERITED'&&pair.body.rows[0].origin_scope_ref===A.R,'paired selectors, exact business grant');
    await unchanged(c,o,ok);
  });
  await test('MC04-UI002-02',async(o,ok)=>{
    const c=await census();
    o.unverified=unverified.body;ok(unverified.status===409&&unverified.body.reason==='ENVIRONMENT_NOT_DEMO','database marker required');
    for(const [label,p,status,reason] of [
      ['member',resolve(input,'viewer'),403],['other',resolve(input,'other'),403],['tenant',resolve(input,'owner',B.R,B.T),403],
      ['scope',resolve(input,'owner',B.R),403],['unrelated',resolve({...input,selectors:[{...attr,record_ref:uuid()}]}),422,'configuration_selector_unknown'],
      ['wrongKind',resolve(tracking),422,'configuration_scope_kind_not_allowed'],['history',resolve({...input,view_mode:'AUTHORIZED_HISTORICAL',occurrence_ref:ref}),400],
      ['badPair',resolve({...input,selectors:[attr,{...entity,record_ref:uuid()}]}),400],['time',resolve({...input,as_of:'infinity'}),400],
      ['key',call('owner',op,{...base,input,idempotency_key:'forbidden'}),400]]){
      const r=await p;o[label]=r.body;
      ok(r.status===status&&(!reason||r.body.reason===reason)&&!r.body.rows&&!r.body.receipt,label+' denied without rows or receipt');
    }
    await unchanged(c,o,ok);
  });
  await test('MC04-UI002-03',async(o,ok)=>{
    const c=await census();
    for(const [name,x,scope,state,reasons] of [
      ['before',{...input,as_of},A.R,'NO_CURRENT_EFFECT',['NO_SOURCE_ROW_AT_AS_OF']],
      ['tracking',tracking,sc,'BLOCKED',['HELD','TRACKING_MANDATORY_SOURCE_ABSENT']],
      ['generic',generic,A.R,'UNSUPPORTED',['SETTING_FAMILY_NOT_BUILT_IN_G']]]){
      const r=await resolve(x,'owner',scope),row=r.body.rows?.[0];o[name]=r.body;
      ok(r.status===200&&row?.state===state&&JSON.stringify(row.reason_keys)===JSON.stringify(reasons)&&!!row.definition_version&&
        Number.isFinite(row.policy_epoch)&&!row.effective_value_ref&&!r.body.receipt&&!r.body.status,name+' native state and reason only');
    }
    await unchanged(c,o,ok);
  });
}catch(e){OUT.setup={status:'FAIL',observed:{error:String(e?.stack??e).slice(0,1500)}};}
finally{process.exit(await H.finish('ui_002_postgres')?0:1);}
