// UI slice B02-C (configuration settings, profile activation preview): UI-03 reads and the console route over the REAL writers.
// Real PostgreSQL, an ACTUAL restricted LOGIN role (member of c10_app_writer), SYNTHETIC data only. The profile catalog (business, profile
// version, pack version, compatibility rule) is FIXTURE setup exactly as tests/b02-profile-activation-postgres.mjs does it (deployment-owned,
// no writer: 043 B-3); everything after that goes through the console route.
//   UC-01 configuration read: a ResolveEffectiveConfiguration holder reads the workspace's fields; a member without it and a non-member are
//         refused 42501; nothing is written.
//   UC-02 DefineAttribute: a list field commits with a receipt, the same key replays it, the list shows it in effect; a new version without
//         the current version is refused with the rule named; with it, version 2 is stored; mismatched details are refused with the rule
//         named; the held kinds (reference, units, tracking, setting values) are refused before the database.
//   UC-03 profile catalog: a ComposeProfile / PreviewActivation holder reads businesses, profiles and packs; others are refused.
//   UC-04 compose and preview: a fitting plan and a non-fitting one (with the writer's reasons) are stored; the same key replays; the
//         fitting plan's preview is stored (receipt with what would change); a non-fitting plan cannot be previewed (rule named);
//         ActivateProfile is held before the database.
// Usage: node ui/tests/ui-b02c-postgres.mjs <unix-socket-dir> <database>
import {uiHarness} from './lib-ui.mjs';
import {createWorkspaceConsoleRoute} from '../../src/workspace-console-route.ts';
import {createWorkspaceConsole} from '../../src/workspace-console-postgres.ts';

const [socketDir,database]=process.argv.slice(2);
const H=await uiHarness('uic',['owner','staff','outsider'],{socketDir,database});
const {w,census,delta,test,setup,finish,bearer,verify,key}=H;
const empty=d=>Object.keys(d).length===0;
const onlyDecisions=d=>Object.keys(d).every(t=>t==='iam.scope_decision');
const route=createWorkspaceConsoleRoute(createWorkspaceConsole(w,verify));
const call=async(who,op,body)=>route({method:'POST',path:'/api/v1/workspace/'+op,authorization:await bearer(who),body});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ok=false;
try{
  const {A}=await setup({A:['owner','staff'],B:['outsider']});
  await H.normalMode();
  for(const a of ['DefineAttribute','ResolveEffectiveConfiguration','ComposeProfile','PreviewActivation'])await A.grant('owner',a);
  const base={tenant_id:A.T,scope_id:A.R};
  const {PROFILE:PR,business:BZ,pack:PACK}=await H.profileCatalog(A,'uic');const PROFILE={empty:PR.basic,alpha:PR.pharmacy};
  await test('UC-01',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','configuration',base);o.status=r.status;o.rows=r.body.rows;
    ok(r.status===200&&Array.isArray(r.body.rows)&&r.body.rows.length===0,'holder reads an empty list');
    o.staff=(await call('staff','configuration',base)).body;ok(o.staff?.code==='not_authorized','member without the read authority refused');
    o.outsider=(await call('outsider','configuration',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
    // Lead integration Q02b review round 2 (SEC-R2-2): the read admits under its own K-5 row, the resolver's class (MANDATORY), so a
    // resource hold holds it exactly as it holds ResolveEffectiveConfiguration
    o.k5=(await H.admin`SELECT action_key||':'||work_class||':'||array_to_string(handlers,'+')||':'||handler_migration AS r FROM sas.action_work_class
      WHERE 'ui_attribute_schemas'=ANY(handlers) OR (handler_migration='069' AND action_key NOT IN ('PublishMetricDefinition','PublishReport','RefreshProjection'))
        OR action_key IN ('ReadAttributeSchemas','ResolveEffectiveConfiguration') ORDER BY 1`).map(x=>x.r);
    // Q04: 081 (HW5) carries the TR lane's provisional label '069' on its K-1/K-5 rows for C/192, C/75 and C/74; only those three are excluded by name
    o.k5_tr=(await H.admin`SELECT action_key FROM sas.action_work_class WHERE handler_migration='069' AND action_key<>'ReadAttributeSchemas' ORDER BY 1`).map(x=>x.action_key);
    ok(JSON.stringify(o.k5_tr)===JSON.stringify(['PublishMetricDefinition','PublishReport','RefreshProjection']),'the only other 069-labelled K-5 rows are the HW5 RPT keys');
    ok(JSON.stringify(o.k5)===JSON.stringify(['ReadAttributeSchemas:MANDATORY:ui_attribute_schemas:069',
      'ResolveEffectiveConfiguration:MANDATORY:resolve_effective_configuration:055']),'K-5 row ReadAttributeSchemas MANDATORY, as the resolver');
  });
  await test('UC-02',async(o,ok)=>{
    const from=new Date(Date.now()+500).toISOString();
    const input={entity_kind:'mdm.party',attribute_key:'customer_grade',value_type:'ENUM',sensitivity:'internal',allowed_values:['A','B','C'],effective_from:from};
    const k=key('def');
    const d=await call('owner','define_attribute',{...base,input,idempotency_key:k});o.define=d.body;
    ok(d.status===200&&d.body.status==='COMMITTED'&&typeof d.body.receipt?.attribute_schema_id==='string'&&String(d.body.receipt.version)==='1','field stored with a receipt');
    const c1=await census();
    const again=await call('owner','define_attribute',{...base,input,idempotency_key:k});o.replay=again.body.status;
    ok(again.body.status==='REPLAYED'&&again.body.receipt?.attribute_schema_id===d.body.receipt?.attribute_schema_id,'same key replays');
    o.replayChanged=delta(c1,await census());ok(onlyDecisions(o.replayChanged),'replay writes nothing but the decision record');
    await sleep(800);
    const l=await call('owner','configuration',base);o.list=l.body.rows;
    const row=l.body.rows?.find(x=>x.attribute_key==='customer_grade');
    ok(row?.in_effect===true&&row.effective_state==='ACTIVE'&&JSON.stringify(row.allowed_values)==='["A","B","C"]','list shows it in effect');
    const c2=await census();
    const later=new Date(Date.now()+1000).toISOString();
    o.noVersion=(await call('owner','define_attribute',{...base,input:{...input,effective_from:later},idempotency_key:key('def')})).body;
    ok(o.noVersion.code==='refused_invalid'&&o.noVersion.reason==='expected_version_required','new version needs the current one, rule named');
    o.incoherent=(await call('owner','define_attribute',{...base,input:{...input,attribute_key:'note',value_type:'TEXT'},idempotency_key:key('def')})).body;
    ok(o.incoherent.code==='refused_invalid'&&typeof o.incoherent.reason==='string','list values on a text field refused, rule named');
    o.staff=(await call('staff','define_attribute',{...base,input:{...input,attribute_key:'x1'},idempotency_key:key('def')})).body;ok(o.staff.code==='not_authorized','caller without DefineAttribute refused');
    const dr=delta(c2,await census());o.refusedChanged=dr;ok(!dr['pol.attribute_schema']&&!dr['ops.command_receipt'],'refusals store nothing');
    const v2=await call('owner','define_attribute',{...base,input:{...input,allowed_values:['A','B','C','D'],effective_from:later,expected_version:1},idempotency_key:key('def')});
    o.v2=v2.body;ok(v2.status===200&&String(v2.body.receipt?.version)==='2','version 2 stored');
    for(const op of ['define_attribute_reference','define_attribute_units','enable_tracking','publish_configuration_assignment','reset_configuration_assignment']){
      const h=await call('owner',op,{...base,input:{},idempotency_key:key(op)});o[op]=h.body;ok(h.status===403&&h.body.code==='held',op+' held');}
  });
  let fit,misfit;
  await test('UC-03',async(o,ok)=>{
    const c0=await census();
    const r=await call('owner','profile',base);const rows=r.body.rows??[];o.kinds=[...new Set(rows.map(x=>x.kind))].sort();
    ok(r.status===200&&rows.some(x=>x.kind==='BUSINESS'&&x.id===BZ)&&rows.filter(x=>x.kind==='PROFILE').length===2&&rows.some(x=>x.kind==='PACK'&&x.id===PACK),'businesses, profiles and packs');
    ok(!rows.some(x=>x.kind==='PLAN'),'no plan yet');
    o.staff=(await call('staff','profile',base)).body;ok(o.staff?.code==='not_authorized','member without profile authority refused');
    o.outsider=(await call('outsider','profile',base)).body;ok(o.outsider?.code==='not_authorized','non-member refused');
    o.changed=delta(c0,await census());ok(empty(o.changed),'nothing written');
  });
  await test('UC-04',async(o,ok)=>{
    const k=key('cp');
    const c=await call('owner','compose_profile',{...base,input:{business_id:BZ,profile_version_id:PROFILE.empty,pack_version_ids:[],method_version_ids:[]},idempotency_key:k});
    o.fit=c.body;fit=c.body.receipt?.activation_plan_id;ok(c.status===200&&c.body.receipt?.result==='COMPATIBLE'&&typeof fit==='string','fitting plan stored');
    o.replay=(await call('owner','compose_profile',{...base,input:{business_id:BZ,profile_version_id:PROFILE.empty,pack_version_ids:[],method_version_ids:[]},idempotency_key:k})).body.status;
    ok(o.replay==='REPLAYED','same key replays');
    const m=await call('owner','compose_profile',{...base,input:{business_id:BZ,profile_version_id:PROFILE.alpha,pack_version_ids:[PACK],method_version_ids:[]},idempotency_key:key('cp')});
    o.misfit=m.body;misfit=m.body.receipt?.activation_plan_id;
    ok(m.status===200&&m.body.receipt?.result==='REJECTED'&&Array.isArray(m.body.receipt.reasons)&&m.body.receipt.reasons.length>0,'non-fitting plan stored with the writer reasons');
    const p=await call('owner','preview_activation',{...base,input:{activation_plan_id:fit},idempotency_key:key('pv')});o.preview=p.body;
    ok(p.status===200&&typeof p.body.receipt?.preview_hash==='string'&&p.body.receipt.open_obligations===0&&Array.isArray(p.body.receipt.eligible_actions),'preview stored with what would change');
    o.previewMisfit=(await call('owner','preview_activation',{...base,input:{activation_plan_id:misfit},idempotency_key:key('pv')})).body;
    ok(o.previewMisfit.code==='refused_invalid'&&o.previewMisfit.reason==='activation_plan_not_previewable','non-fitting plan cannot be previewed, rule named');
    const l=await call('owner','profile',base);const plans=(l.body.rows??[]).filter(x=>x.kind==='PLAN');o.plans=plans;
    ok(plans.some(x=>x.id===fit&&x.state==='PREVIEWED'&&x.previewed===true)&&plans.some(x=>x.id===misfit&&x.state==='REJECTED'&&x.reasons?.length>0),'plans listed with state and reasons');
    ok(!JSON.stringify(plans).includes('"manifest'),'no manifest body in the list');
    const c3=await census();
    const h=await call('owner','activate_profile',{...base,input:{},idempotency_key:key('act')});o.activate=h.body;
    ok(h.status===403&&h.body.code==='held'&&h.body.reason==='PROFILE_ACTIVATION_PROOF_HELD','activation held before the database');
    ok(empty(delta(c3,await census())),'held activation writes nothing');
  });
}catch(e){H.OUT.setup={status:'FAIL',failed:['setup: '+(e?.code?e.code+':':'')+(e?.message??e)]};}
finally{ok=await finish('ui_b02c_postgres');}
process.exit(ok?0:1);
